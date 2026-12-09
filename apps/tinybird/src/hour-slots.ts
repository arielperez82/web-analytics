import { tzSql } from "./time-zone";
import { backwardRangeCheckSql, currentWindowSql, isComparingSql, previousWindowSql } from "./window";

export type Period = "current" | "previous";

const SECONDS_PER_HOUR = 3600;
const MAX_BUCKETS = 744;
const MAX_HOURLY_BARS = 200;
const HOURS_PER_DAY = 24;
const WIDE_BUCKET_HOURS = 4;
const TOO_MANY_BUCKETS = `An hourly series covers at most ${MAX_BUCKETS} buckets`;

const BUCKET_HOURS = `{{ Int32(bucket_hours, 1, description="Hours per bucket from 1 to 24; chosen from the span when not given") }}`;

/**
 * The window an hourly series covers and the window it is compared with: whole local days in tz, or the exact
 * instants from_at and to_at, which win when given. The bucket size is the one asked for, else one hour for
 * exact instants or for days that fit in 200 hourly bars, else four hours. A bucket outside 1 to 24 hours, a
 * window of more than 744 buckets or one that ends before it starts is refused.
 */
export const hourWindowSql = `
        SELECT
            *,${previousWindowSql},
            toUInt32({% if defined(bucket_hours) %} ${BUCKET_HOURS} {% elif defined(from_at) %} 1 {% else %} if((dateDiff('day', current_start, current_end) + 1) * ${HOURS_PER_DAY} <= ${MAX_HOURLY_BARS}, 1, ${WIDE_BUCKET_HOURS}) {% end %})
                + throwIf({% if defined(bucket_hours) %} ${BUCKET_HOURS} < 1 OR ${BUCKET_HOURS} > 24 {% else %} 0 {% end %}, 'bucket_hours must be between 1 and 24') AS bucket_size,
            {% if defined(from_at) %} ceil(dateDiff('second', current_start_at, current_end_at) / (${SECONDS_PER_HOUR} * bucket_size))
            {% else %} if(bucket_size = 1, ceil(dateDiff('second', current_start_at, current_end_at) / ${SECONDS_PER_HOUR}), (dateDiff('day', current_start, current_end) + 1) * ceil(${HOURS_PER_DAY} / bucket_size))
            {% end %} AS bucket_count,
            bucket_size
                + throwIf(bucket_count > ${MAX_BUCKETS}, '${TOO_MANY_BUCKETS}')
                + ${backwardRangeCheckSql("current_start_at", "current_end_at")} AS checked_bucket_size
        FROM (
            SELECT
                current_start,
                current_end,
                current_start - (dateDiff('day', current_start, current_end) + 1) AS previous_start,${currentWindowSql}
            FROM (
                SELECT
                    {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive, read in tz") }}) {% else %} today() - 6 {% end %} AS current_start,
                    {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end
            )
        )`;


const localMidnightSql = (day: string): string => `toDateTime(${day}, ${tzSql})`;

/**
 * The step a moment falls in, as its day and its hour from the start of that day: for whole days the local day
 * counted from the period's first and the whole hours since that day's local midnight, so the hours restart at
 * every midnight; for exact instants the hours since the start of the period.
 */
export const stepOfSql = (moment: string, period: Period): string => `
                {% if defined(from_at) %} (toInt64(0), toUInt64(intDiv(toUInt32(${moment}) - toUInt32((SELECT ${period}_start_at FROM date_calculations)), ${SECONDS_PER_HOUR})))
                {% else %} (toInt64(dateDiff('day', (SELECT toDate(${period}_start_at, ${tzSql}) FROM date_calculations), toDate(${moment}, ${tzSql}))),
                    toUInt64(intDiv(toUInt32(${moment}) - toUInt32(${localMidnightSql(`toDate(${moment}, ${tzSql})`)}), ${SECONDS_PER_HOUR})))
                {% end %}`;

/**
 * range() over a count that waits on the window checks, so a window that ends before it starts is refused instead
 * of its negative count wrapping to an array too large to build, and that never goes below zero.
 */
const checkedRangeSql = (count: string): string =>
  `range(toUInt64(greatest(0, ${count})) * toUInt64(checked_bucket_size > 0))`;

const hoursFromSql = (from: string, to: string): string =>
  checkedRangeSql(`ceil(dateDiff('second', ${from}, ${to}) / ${SECONDS_PER_HOUR})`);

const periodStepsSql = (period: Period): string => `
            SELECT
                '${period}' AS period,
                k,
                k.1 AS day_offset,
                {% if defined(from_at) %} addSeconds(${period}_start_at, k.2 * ${SECONDS_PER_HOUR})
                {% else %} addSeconds(${localMidnightSql(`toDate(${period}_start_at, ${tzSql}) + day_offset`)}, k.2 * ${SECONDS_PER_HOUR})
                {% end %} AS step_at,
                toHour(toTimeZone(step_at, ${tzSql})) AS local_hour,
                {% if defined(from_at) %} toUInt64(intDiv(k.2, checked_bucket_size)) {% else %} toUInt64(intDiv(local_hour, checked_bucket_size)) {% end %} AS bucket,
                checked_bucket_size AS size
            FROM date_calculations
            ARRAY JOIN
                {% if defined(from_at) %} arrayMap(h -> (toInt64(0), toUInt64(h)), ${hoursFromSql(`${period}_start_at`, `${period}_end_at`)})
                {% else %} arrayFlatten(arrayMap(d -> arrayMap(h -> (toInt64(d), toUInt64(h)),
                    ${hoursFromSql(localMidnightSql(`toDate(${period}_start_at, ${tzSql}) + d`), localMidnightSql(`toDate(${period}_start_at, ${tzSql}) + d + 1`))}),
                    ${checkedRangeSql("dateDiff('day', current_start, current_end) + 1")}))
                {% end %} AS k`;

/**
 * Every hour of each period, with the slot it belongs to: for whole days its local day, its bucket of local hours
 * and, for single hours, which occurrence of a repeated local hour it is; for exact instants how many buckets it
 * lies after the start.
 */
export const hourStepsSql = `
        SELECT
            *,
            {% if defined(from_at) %} toUInt64(1) {% else %} if(size = 1, toUInt64(row_number() OVER (PARTITION BY period, day_offset, local_hour ORDER BY k)), toUInt64(1)) {% end %} AS occurrence
        FROM (
            ${periodStepsSql("current")}
            {% if ${isComparingSql} %} UNION ALL ${periodStepsSql("previous")} {% end %}
        )`;

const offsetTextSql = (seconds: string): string =>
  `concat(if(${seconds} < 0, '-', '+'), leftPad(toString(intDiv(abs(${seconds}), 3600)), 2, '0'), ':', leftPad(toString(intDiv(abs(${seconds}) % 3600, 60)), 2, '0'))`;

/**
 * Every slot of each period with the instant it starts and its label on the local clock. A label that would be
 * shown twice in a period, the hour repeated when the clocks go back, carries its UTC offset.
 */
export const hourSlotsSql = `
        SELECT
            period,
            day_offset,
            bucket,
            occurrence,
            start_at,
            position,
            if(count() OVER (PARTITION BY period, base_label) > 1, concat(base_label, ${offsetTextSql("offset_seconds")}), base_label) AS label
        FROM (
            SELECT
                period,
                day_offset,
                bucket,
                occurrence,
                min(step_at) AS start_at,
                min(k.2) AS position,
                formatDateTime(start_at, '%Y-%m-%d %H:%i:%S', ${tzSql}) AS base_label,
                timeZoneOffset(toTimeZone(start_at, ${tzSql})) AS offset_seconds
            FROM hour_steps
            GROUP BY period, day_offset, bucket, occurrence
        )`;

/**
 * Where a slot falls within its day: the hour it starts at, counted from the day's start, in the range when the range
 * has it, else in the compared period. Rows are ordered by it, so hours repeated when the clocks go back are listed
 * in the order they happen.
 */
const slotPositionSql = ({ current, compared }: { readonly current: string; readonly compared: string }): string =>
  `{% if ${isComparingSql} %} if(${current}.present = 1, ${current}.position, ${compared}.position) {% else %} ${current}.position {% end %}`;

const SLOT_KEY = ["day_offset", "bucket", "occurrence"] as const;

const sameSlotSql = (left: string, right: string): string =>
  SLOT_KEY.map((column) => `${left}.${column} = ${right}.${column}`).join(" AND ");

const LOCAL_DATE_LENGTH = "2026-01-01".length;

/**
 * The label of a slot the range lacks but the compared period has: the range's day with the local time the compared
 * slot is labelled with, offset included, so the hour the clocks skip on the day they go forward keeps its hour and
 * the second of the hours repeated only on the compared day, whole or half, is not shown twice.
 */
const missingSlotLabelSql = ({ keys, compared }: { readonly keys: string; readonly compared: string }): string =>
  `{% if ${isComparingSql} %} concat(toString((SELECT current_start FROM date_calculations) + ${keys}.day_offset), substring(${compared}.label, ${LOCAL_DATE_LENGTH + 1})) {% else %} '' {% end %}`;

/**
 * The window's checks plus the count of the rows the series shows: every slot of either period, so a compared hour
 * repeated when the clocks go back counts too, refused above 744.
 */
export const checkedSlotsSql = `
        SELECT throwIf(uniqExact(day_offset, bucket, occurrence) > ${MAX_BUCKETS}, '${TOO_MANY_BUCKETS}') = 0 AS within_cap
        FROM hour_steps`;

/**
 * True once the window has passed its checks. Every scan of an hourly series ANDs it into its filter, so ClickHouse
 * evaluates the checks before reading any row and a refused window reads nothing.
 */
export const checkedWindowSql = "(SELECT within_cap FROM checked_slots) = 1";

/** A figure each paired row carries for its slot in the range and, as previous_<name>, in the compared period. */
export type SlotColumn = {
  readonly name: string;
  readonly type: string;
  readonly sql: (perSlot: string) => string;
};

/**
 * Every slot of either period as one row: its key and position, the range's hour and label (or a label of its own
 * when only the compared period has it), the given figures from the range, then the compared hour, label and
 * figures, empty when nothing is compared or the compared period lacks the slot. Read it in SLOT_ORDER_SQL.
 */
export const pairedSlotsSql = (columns: readonly SlotColumn[]): string => `
        SELECT
            keys.day_offset AS day_offset,
            keys.bucket AS bucket,
            keys.occurrence AS occurrence,
            ${slotPositionSql({ current: "c", compared: "p" })} AS position,
            if(c.present = 1, toTimeZone(c.start_at, 'UTC'), NULL) AS hour,
            if(c.present = 1, c.label, ${missingSlotLabelSql({ keys: "keys", compared: "p" })}) AS label,
            ${columns.map(({ name, sql }) => `if(c.present = 1, ${sql("cv")}, NULL) AS ${name}`).join(",\n            ")},
            {% if ${isComparingSql} %}
            if(p.present = 1, toTimeZone(p.start_at, 'UTC'), NULL) AS previous_hour,
            if(p.present = 1, p.label, NULL) AS previous_label,
            ${columns.map(({ name, sql }) => `if(p.present = 1, ${sql("pv")}, NULL) AS previous_${name}`).join(",\n            ")}
            {% else %}
            CAST(NULL AS Nullable(DateTime('UTC'))) AS previous_hour,
            CAST(NULL AS Nullable(String)) AS previous_label,
            ${columns.map(({ name, type }) => `CAST(NULL AS Nullable(${type})) AS previous_${name}`).join(",\n            ")}
            {% end %}
        FROM (SELECT DISTINCT day_offset, bucket, occurrence FROM hour_slots) keys
        LEFT JOIN (SELECT *, toUInt8(1) AS present FROM hour_slots WHERE period = 'current') c ON ${sameSlotSql("keys", "c")}
        LEFT JOIN (SELECT * FROM per_slot WHERE period = 'current') cv ON ${sameSlotSql("keys", "cv")}
        {% if ${isComparingSql} %}
        LEFT JOIN (SELECT *, toUInt8(1) AS present FROM hour_slots WHERE period = 'previous') p ON ${sameSlotSql("keys", "p")}
        LEFT JOIN (SELECT * FROM per_slot WHERE period = 'previous') pv ON ${sameSlotSql("keys", "pv")}
        {% end %}`;

/** Paired rows in the order the slots happen: by day, then where the slot starts in it, then bucket and occurrence. */
export const SLOT_ORDER_SQL = "ORDER BY day_offset, position, bucket, occurrence";
