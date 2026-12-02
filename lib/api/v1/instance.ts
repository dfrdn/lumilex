/** Which build of Lumilex is answering: the deployed commit, or `dev`. */
export function instanceVersion(): string {
  return process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || 'dev';
}
