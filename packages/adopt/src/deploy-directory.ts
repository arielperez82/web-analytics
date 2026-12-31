export const DEPLOY_PIN = 'tinybird/web-analytics.pin';
export const LOGIN_IGNORE = 'tinybird/.gitignore';

const LOGIN_FILE = '.tinyb';

export const ignoresLogin = (source: string): boolean =>
  source
    .split('\n')
    .map(line => line.trim())
    .filter(line => line === LOGIN_FILE || line === `!${LOGIN_FILE}`)
    .at(-1) === LOGIN_FILE;

export const ignoreLogin = (source: string): string => {
  if (ignoresLogin(source)) return source;
  const separator = source === '' || source.endsWith('\n') ? '' : '\n';
  return `${source}${separator}${LOGIN_FILE}\n`;
};
