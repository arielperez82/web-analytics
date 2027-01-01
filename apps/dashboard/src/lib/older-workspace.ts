/** The status for a question the project's workspace is too old to answer; asking again cannot help. */
export const UNSUPPORTED_STATUS = 501;

export const MISSING_REPORT = {
  status: UNSUPPORTED_STATUS,
  body: { error: "This project’s workspace does not have this report yet. Updating the workspace adds it." },
} as const;

const HTTP_NOT_FOUND = 404;

export const isMissingReport = ({
  name,
  status,
  error,
}: {
  readonly name: string;
  readonly status: number;
  readonly error: unknown;
}): boolean => status === HTTP_NOT_FOUND && error === `The pipe '${name}' does not exist`;

const inWords = new Intl.ListFormat("en-GB");

export const unsupportedFilterAnswer = (filters: readonly string[]) => ({
  status: UNSUPPORTED_STATUS,
  body: {
    error: `On this project’s workspace, this report does not support ${inWords.format(filters)} yet. Updating the workspace adds it.`,
  },
});
