/** What this edition includes. Everything else links to the hosted edition. */
export const HOSTED_URL = 'https://researchgapfinder.com';
export const OSS_MODES = ['discover', 'validate'] as const;
export const isOssMode = (mode: string) => (OSS_MODES as readonly string[]).includes(mode);
export const GITHUB_URL = 'https://github.com/MMMCreatives/research-gap-finder';
