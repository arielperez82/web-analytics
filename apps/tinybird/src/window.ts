import { p } from "@tinybirdco/sdk";

import { tenantScopeSql } from "./tenant";
import { tzSql } from "./time-zone";

const FROM_AT = `{{ String(from_at, description="First instant, inclusive, ISO 8601 such as 2026-11-10T05:00:00Z. Replaces the day range; on the hour so the hourly tables line up") }}`;
const TO_AT = `{{ String(to_at, description="Last instant, exclusive, ISO 8601; defaults to the end of the current hour when from_at is set") }}`;

const AS_OF_DESCRIPTION =
  "The instant taken as now, ISO 8601: an open window (from_at without to_at) ends at the end of its hour. Now when missing; give calls that must agree the same one";

/** Now, or the instant the request gives as now, so separate calls can close an open window on the same hour. */
const nowSql = `{% if defined(as_of) %} parseDateTimeBestEffort({{ String(as_of, description="${AS_OF_DESCRIPTION}") }}, 'UTC') {% else %} now('UTC') {% end %}`;

const openWindowEndSql = `addHours(toStartOfHour(${nowSql}), 1)`;

/**
 * A request may give its range as exact instants instead of whole days. Then `from_at` starts the
 * range, `to_at` ends it (the end of the current hour when missing, so the length is whole hours) and the period before it is the same length, ending where
 * the range starts. Without `from_at` the days decide, as before.
 */
export const windowParams = {
  from_at: p.string().optional().describe("First instant, inclusive, ISO 8601; replaces date_from and date_to"),
  to_at: p.string().optional().describe("Last instant, exclusive, ISO 8601; the end of the current hour when missing"),
  as_of: p.string().optional().describe(AS_OF_DESCRIPTION),
};

export const TO_AT_ALONE_ERROR = "to_at ends an exact window, so it needs from_at";

const BACKWARD_RANGE_ERROR = "The range must end after it starts";

/** Refuses a range that does not end after it starts; zero otherwise. */
export const backwardRangeCheckSql = (start: string, end: string): string =>
  `throwIf(${end} <= ${start}, '${BACKWARD_RANGE_ERROR}')`;

/** The range asked for, as instants; one that does not end after it starts is refused wherever its end is read. */
export const currentWindowSql = `
            {% if defined(to_at) and not defined(from_at) %} {{ custom_error({'error': '${TO_AT_ALONE_ERROR}'}) }} {% end %}
            {% if defined(from_at) %} parseDateTimeBestEffort(${FROM_AT}, 'UTC') {% else %} toDateTime(current_start, ${tzSql}) {% end %} AS current_start_at,
            {% if defined(from_at) %} {% if defined(to_at) %} parseDateTimeBestEffort(${TO_AT}, 'UTC') {% else %} ${openWindowEndSql} {% end %} {% else %} toDateTime(current_end + 1, ${tzSql}) {% end %} AS asked_end_at,
            asked_end_at + ${backwardRangeCheckSql("current_start_at", "asked_end_at")} AS current_end_at`;

/** A day range that starts before this day starts at the first day with data instead, so All Time covers only the days a site has existed. */
export const BEFORE_ANY_DATA = "2010-01-01";

const DATE_FROM = `toDate({{ String(date_from, description="First day, inclusive, read in tz") }})`;

const firstDataDaySql = `(SELECT toDate(minOrNull(first_seen), ${tzSql}) FROM tenant_domains_mv WHERE 1${tenantScopeSql}
                {% if defined(domain) %} AND domain = {{ String(domain, description="Filter by domain") }} {% end %})`;

export const startAtFirstDataSql = `{% if defined(date_from) %} if(${DATE_FROM} < toDate('${BEFORE_ANY_DATA}'), greatest(${DATE_FROM}, ifNull(${firstDataDaySql}, ${DATE_FROM})), ${DATE_FROM}) {% else %} today() - 6 {% end %} AS current_start`;

export const COMPARE_CHOICES = ["previous_period", "previous_week", "previous_month", "previous_year"] as const;

const COMPARE_DESCRIPTION =
  "The period to compare with: previous_period (as long, right before), previous_week, previous_month or previous_year (the same local start that much earlier, as long); replaces the compared bounds";

const COMPARE = `{{ String(compare, description="${COMPARE_DESCRIPTION}") }}`;

export const compareWindowParams = {
  compare_from: p.string().optional().describe("First day of the comparison period; give it with compare_to, as long as the current range"),
  compare_to: p.string().optional().describe("Last day of the comparison period, inclusive; give it with compare_from"),
  compare_from_at: p.string().optional().describe("First instant of the comparison window, ISO 8601; give it with compare_to_at, as long as the current window"),
  compare_to_at: p.string().optional().describe("Last instant of the comparison window, exclusive, ISO 8601; give it with compare_from_at"),
  compare: p.string().optional().describe(COMPARE_DESCRIPTION),
};

export const isComparingSql = `((defined(include_previous_period) and include_previous_period == 'true') or defined(compare) or defined(compare_from) or defined(compare_to) or defined(compare_from_at) or defined(compare_to_at))`;

const compareError = (message: string): string => `{{ custom_error({'error': '${message}'}) }}`;

const requireHourlyCompareSql = `
            {% if defined(compare_from) or defined(compare_to) %} ${compareError("An exact window is compared with compare_from_at and compare_to_at, not days")} {% end %}
            {% if not (defined(compare_from_at) and defined(compare_to_at)) %} ${compareError("Comparing needs both compare_from_at and compare_to_at")} {% end %}`;

const requireDailyCompareSql = `
            {% if defined(compare_from_at) or defined(compare_to_at) %} ${compareError("A day range is compared with compare_from and compare_to, not instants")} {% end %}
            {% if not (defined(compare_from) and defined(compare_to)) %} ${compareError("Comparing needs both compare_from and compare_to")} {% end %}`;

const COMPARE_FROM_AT = `parseDateTimeBestEffort({{ String(compare_from_at) }}, 'UTC')`;
const COMPARE_TO_AT = `parseDateTimeBestEffort({{ String(compare_to_at) }}, 'UTC')`;
const COMPARE_FROM_DAY = `toDateTime(toDate({{ String(compare_from) }}), ${tzSql})`;
const COMPARE_TO_DAY = `toDateTime(toDate({{ String(compare_to) }}) + 1, ${tzSql})`;

const compareSpanSql = `
                + throwIf(dateDiff('second', ${COMPARE_FROM_AT}, ${COMPARE_TO_AT}) != dateDiff('second', current_start_at, current_end_at), 'The compared window must be as long as the current window')`;

const compareDaysSql = `
                + throwIf(dateDiff('day', ${COMPARE_FROM_DAY}, ${COMPARE_TO_DAY}, ${tzSql}) != dateDiff('day', current_start_at, current_end_at, ${tzSql}), 'The compared days must be as many as the current days')`;

const choiceGuardSql = `
                {% if defined(compare_from) or defined(compare_to) or defined(compare_from_at) or defined(compare_to_at) %} ${compareError("Give compare or the compared bounds, not both")} {% end %}
                {% if String(compare) not in ${JSON.stringify(COMPARE_CHOICES).replaceAll('"', "'")} %} ${compareError("compare must be one of previous_period, previous_week, previous_month or previous_year")} {% end %}`;

const BEFORE_1970_ERROR = "The compared period would start before 1970";

const shiftedSql = (start: string, before: string): string => `multiIf(
                    ${COMPARE} = 'previous_week', subtractWeeks(${start}, 1),
                    ${COMPARE} = 'previous_month', subtractMonths(${start}, 1),
                    ${COMPARE} = 'previous_year', subtractYears(${start}, 1),
                    ${before})`;

const RANGE_DAYS = "(dateDiff('day', current_start, current_end) + 1)";

const comparedDaySql = shiftedSql("toDate32(current_start)", `subtractDays(toDate32(current_start), ${RANGE_DAYS})`);

const SPAN_SECONDS = "dateDiff('second', current_start_at, current_end_at)";

const namedStartSql = `
                {% if defined(from_at) %}
                toTimeZone(${shiftedSql(`toTimeZone(current_start_at, ${tzSql})`, `toTimeZone(subtractSeconds(current_start_at, ${SPAN_SECONDS}), ${tzSql})`)}, 'UTC')
                    + throwIf(${shiftedSql(`toDateTime64(current_start_at, 0, ${tzSql})`, `subtractSeconds(toDateTime64(current_start_at, 0, ${tzSql}), ${SPAN_SECONDS})`)} < toDateTime64('1970-01-01 00:00:00', 0, 'UTC'), '${BEFORE_1970_ERROR}')
                {% else %}
                toDateTime(${comparedDaySql}, ${tzSql})
                    + throwIf(${comparedDaySql} < toDate32('1970-01-01'), '${BEFORE_1970_ERROR}')
                {% end %}`;

const namedEndSql = `{% if defined(from_at) %} addSeconds(previous_start_at, ${SPAN_SECONDS}) {% else %} toDateTime(${comparedDaySql} + ${RANGE_DAYS}, ${tzSql}) {% end %}`;

export const previousWindowSql = `
            {% if defined(compare) %} ${choiceGuardSql} ${namedStartSql}
            {% elif ${isComparingSql} %}
                {% if defined(from_at) %} ${requireHourlyCompareSql}
                ${COMPARE_FROM_AT} ${compareSpanSql}
                {% else %} ${requireDailyCompareSql}
                ${COMPARE_FROM_DAY} ${compareDaysSql}
                {% end %}
            {% elif defined(from_at) %} subtractSeconds(current_start_at, dateDiff('second', current_start_at, current_end_at))
            {% else %} toDateTime(previous_start, ${tzSql}) {% end %} AS previous_start_at,
            {% if defined(compare) %} ${namedEndSql}
            {% elif ${isComparingSql} %}
                {% if defined(from_at) %} ${COMPARE_TO_AT} {% else %} ${COMPARE_TO_DAY} {% end %}
            {% else %} current_start_at {% end %} AS previous_end_at`;

export const comparedWindowSql = `${currentWindowSql},${previousWindowSql}`;

export const exactRangeSql = `timestamp >= parseDateTimeBestEffort(${FROM_AT}, 'UTC')
                AND timestamp < {% if defined(to_at) %} parseDateTimeBestEffort(${TO_AT}, 'UTC') {% else %} ${openWindowEndSql} {% end %}`;

export const DAYS_ONLY_ERROR = "A daily series is read in whole days: give date_from and date_to, not from_at or to_at";

/** A day series reads whole days only; an exact window would move the scan off the days it lists, so it is refused. */
export const daysOnlySql = `{% if defined(from_at) or defined(to_at) %} ${compareError(DAYS_ONLY_ERROR)} {% end %}`;

/** The value when the request compares, else a null of the given type, so the columns are the same either way. */
export const whenComparingSql = (value: string, type: string): string =>
  `{% if ${isComparingSql} %} toNullable(${value}) {% else %} CAST(NULL AS Nullable(${type})) {% end %}`;

/** Every day of the range, paired with the day at the same place in the period it is compared with. */
export const pairedDaysSql = `
        SELECT
            current_start + day_offset AS date,
            ${whenComparingSql(`toDate(previous_start_at, ${tzSql}) + day_offset`, "Date")} AS previous_date
        FROM date_calculations
        ARRAY JOIN range(toUInt32(greatest(dateDiff('day', current_start, current_end) + 1, 0))) AS day_offset`;
