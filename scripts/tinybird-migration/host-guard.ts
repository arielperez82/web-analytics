const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

const hostnameOf = (host: string): string | undefined => {
  try {
    return new URL(host).hostname;
  } catch {
    return undefined;
  }
};

export const assertTargetAllowed = ({
  host,
  allowCloudHost,
}: {
  readonly host: string;
  readonly allowCloudHost?: string;
}): void => {
  const hostname = hostnameOf(host);
  const isLocal = hostname !== undefined && LOCAL_HOSTNAMES.includes(hostname);
  const isNamed =
    hostname !== undefined &&
    allowCloudHost !== undefined &&
    allowCloudHost === host;
  if (!isLocal && !isNamed) {
    throw new Error(
      `${host || '(empty host)'} is not a local host and was not named with --allow-cloud-host`
    );
  }
};
