// Links into the documentation in the repository (docs/*.md on GitHub).

export const REPO_URL = 'https://github.com/Herri17/backup-monitor';

/** "settings.md#veraltet-nach" → full GitHub URL. */
export function docUrl(ref: string): string {
  const [file, anchor] = ref.split('#');
  const path = file === 'README.md' ? 'README.md' : `docs/${file}`;
  return `${REPO_URL}/blob/main/${path}${anchor ? `#${anchor}` : ''}`;
}
