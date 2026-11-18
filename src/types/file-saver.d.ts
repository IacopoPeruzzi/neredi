// Tipi minimi di file-saver (il pacchetto non li include); solo ciò che il progetto usa.
declare module "file-saver" {
  export function saveAs(data: Blob | string, filename?: string): void;
}
