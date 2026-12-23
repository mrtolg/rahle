/** The key to look a shortcut up by. On a Turkish keyboard the key printed I types "ı"; it means the same as İ here. */
export function shortcutKey(key) {
  const lower = key.toLocaleLowerCase('tr');
  return lower === 'ı' ? 'i' : lower;
}
