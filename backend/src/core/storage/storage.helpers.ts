/**
 * A Content-Disposition value that keeps a Vietnamese file name (RFC 6266 + RFC 5987):
 * an ASCII fallback for old clients, then the UTF-8 name.
 */
export function contentDisposition(
  type: 'inline' | 'attachment',
  fileName: string,
): string {
  const ascii = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
