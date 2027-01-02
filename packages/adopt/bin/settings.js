export const required = (env, name) => {
    const value = env[name];
    if (value === undefined || value === '') {
        throw new Error(`${name} is not set, or is empty.`);
    }
    return value;
};
