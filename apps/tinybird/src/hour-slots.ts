import { tzSql } from "./time-zone";
import { comparedWindowSql, isComparingSql } from "./window";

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
 * exact instants or for days that fit in 200 hourly bars, else four hours. A bucket outside 1 to 24 hours or a
 * window of more than 744 buckets is refused.
 */
export const hourWindowSql = `
        SELECT
            {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive, read in tz") }}) {% else %} today() - 6 {% end %} AS current_start,
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
            current_start - (dateDiff('day', current_start, current_end) + 1) AS previous_start,
${comparedWindowSql},
            toUInt32({% if defined(bucket_hours) %} ${BUCKET_HOURS} {% elif defined(from_at) %} 1 {% else %} if((dateDiff('day', current_start, current_end) + 1) * ${HOURS_PER_DAY} <= ${MAX_HOURLY_BARS}, 1, ${WIDE_BUCKET_HOURS}) {% end %})
                + throwIf({% if defined(bucket_hours) %} ${BUCKET_HOURS} < 1 OR ${BUCKET_HOURS} > 24 {% else %} 0 {% end %}, 'bucket_hours must be between 1 and 24') AS bucket_size,
            {% if defined(from_at) %} ceil(dateDiff('second', current_start_at, current_end_at) / (${SECONDS_PER_HOUR} * bucket_size))
            {% else %} if(bucket_size = 1, ceil(dateDiff('second', current_start_at, current_end_at) / ${SECONDS_PER_HOUR}), (dateDiff('day', current_start, current_end) + 1) * ceil(${HOURS_PER_DAY} / bucket_size))
            {% end %} AS bucket_count,
            bucket_size
                + throwIf(bucket_count > ${MAX_BUCKETS}, '${TOO_MANY_BUCKETS}') AS checked_bucket_size`;


/** The hour a moment falls in, counted from the start of its period; local hours are whole hours from local midnight. */
export const stepOfSql = (moment: string, period: Period): string =>
  `toUInt64(intDiv(toUInt32(${moment}) - toUInt32((SELECT ${period}_start_at FROM date_calculations)), ${SECONDS_PER_HOUR}))`;

const periodStepsSql = (period: Period): string => `
            SELECT
                '${period}' AS period,
                k,
                addSeconds(${period}_start_at, k * ${SECONDS_PER_HOUR}) AS step_at,
                toHour(toTimeZone(step_at, ${tzSql})) AS local_hour,
                {% if defined(from_at) %} toInt64(0) {% else %} toInt64(dateDiff('day', toDate(${period}_start_at, ${tzSql}), toDate(step_at, ${tzSql}))) {% end %} AS day_offset,
                {% if defined(from_at) %} toUInt64(intDiv(k, checked_bucket_size)) {% else %} toUInt64(intDiv(local_hour, checked_bucket_size)) {% end %} AS bucket,
                checked_bucket_size AS size
            FROM date_calculations
            ARRAY JOIN range(toUInt64(ceil(dateDiff('second', ${period}_start_at, ${period}_end_at) / ${SECONDS_PER_HOUR}))) AS k`;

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
            if(count() OVER (PARTITION BY period, base_label) > 1, concat(base_label, ${offsetTextSql("offset_seconds")}), base_label) AS label
        FROM (
            SELECT
                period,
                day_offset,
                bucket,
                occurrence,
                min(step_at) AS start_at,
                formatDateTime(start_at, '%Y-%m-%d %H:%i:%S', ${tzSql}) AS base_label,
                timeZoneOffset(toTimeZone(start_at, ${tzSql})) AS offset_seconds
            FROM hour_steps
            GROUP BY period, day_offset, bucket, occurrence
        )`;

export const SLOT_KEY = ["day_offset", "bucket", "occurrence"] as const;

export const sameSlotSql = (left: string, right: string): string =>
  SLOT_KEY.map((column) => `${left}.${column} = ${right}.${column}`).join(" AND ");

const LOCAL_TIME_LENGTH = "2026-01-01 00:00:00".length;

/**
 * The label of a slot the range lacks but the compared period has, named by its day and its hour on the local
 * clock: the hour the clocks skip on the day they go forward, or the second of the hours repeated on the compared
 * day the clocks go back, which carries the UTC offset its compared label carries so no label is shown twice.
 */
export const missingSlotLabelSql = ({ keys, compared }: { readonly keys: string; readonly compared: string }): string =>
  `concat(toString((SELECT current_start FROM date_calculations) + ${keys}.day_offset), ' ', leftPad(toString(${keys}.bucket * (SELECT checked_bucket_size FROM date_calculations)), 2, '0'), ':00:00'{% if ${isComparingSql} %}, if(${keys}.occurrence > 1, substring(${compared}.label, ${LOCAL_TIME_LENGTH + 1}), ''){% end %})`;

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
