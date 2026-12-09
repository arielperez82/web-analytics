import { p } from "@tinybirdco/sdk";

import { textParamSql } from "./text-param";

const LOCATION_DESCRIPTION = "Filter by visitor country code, e.g. US";
const DEVICE_DESCRIPTION = "Filter by device: desktop, mobile-ios, mobile-android or bot";
const BROWSER_DESCRIPTION = "Filter by browser: chrome, firefox, safari, opera, ie or unknown";

export const crossFilters = `
            {% if defined(location) %}
            AND location = ${textParamSql({ name: "location", description: LOCATION_DESCRIPTION })}
            {% end %}
            {% if defined(device) %}
            AND device = ${textParamSql({ name: "device", description: DEVICE_DESCRIPTION })}
            {% end %}
            {% if defined(browser) %}
            AND browser = ${textParamSql({ name: "browser", description: BROWSER_DESCRIPTION })}
            {% end %}
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND device != 'bot'
            {% end %}`;

export const crossFilterParams = {
  location: p.string().optional().describe(LOCATION_DESCRIPTION),
  device: p.string().optional().describe(DEVICE_DESCRIPTION),
  browser: p.string().optional().describe(BROWSER_DESCRIPTION),
  include_bots: p.int32().optional(0).describe("1 to count bot traffic as well"),
};
