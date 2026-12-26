import { api, request } from '@/lib/php/client';

export interface GiphyGif {
  id: string;
  preview: string;
  url: string;
}

export const giphyApi = {
  search(q: string, offset = 0, lang = 'it'): Promise<{ gifs: GiphyGif[] }> {
    return api<{ gifs: GiphyGif[] }>(
      `/api/giphy.php?action=search&q=${encodeURIComponent(q)}&offset=${offset}&lang=${lang}`,
    );
  },
  trending(offset = 0): Promise<{ gifs: GiphyGif[] }> {
    return api<{ gifs: GiphyGif[] }>(`/api/giphy.php?action=trending&offset=${offset}`);
  },
};

export async function uploadCommentImage(file: File): Promise<{ url: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await request('/api/upload.php', { method: 'POST', body: fd });
  return res.json() as Promise<{ url: string }>;
}
