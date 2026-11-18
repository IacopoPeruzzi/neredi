// Tipi utente e auth, definiti localmente (NON importati da lib/supabase legacy).

export interface User {
  id: string;
  email?: string;
  display_name?: string;
  role: "fisioterapista";
  gender?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DriveUploadResult {
  fileId: string;
  webViewLink: string;
  mimeType: string;
  size: number;
  reused: boolean;
}
