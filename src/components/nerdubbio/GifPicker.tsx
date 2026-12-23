import { useCallback, useEffect, useRef, useState, type UIEvent } from "react";
import { Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { giphyApi, type GiphyGif } from "@/lib/php/comment-media-client";

const PAGE = 24;

export function GifPicker({ onSelect, onClose }: { onSelect: (url: string) => void; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState("");
  const [gifs, setGifs] = useState<GiphyGif[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const offsetRef = useRef(0);
  const reqRef = useRef(0);

  const fetchPage = useCallback(
    (query: string, offset: number) => (query ? giphyApi.search(query, offset, locale) : giphyApi.trending(offset)),
    [locale],
  );

  // Cambio query / lingua → azzera e ricarica la prima pagina (debounce).
  useEffect(() => {
    const query = q.trim();
    const myReq = ++reqRef.current;
    setLoading(true);
    setErr(false);
    const timer = setTimeout(async () => {
      try {
        const res = await fetchPage(query, 0);
        if (reqRef.current !== myReq) return;
        setGifs(res.gifs);
        offsetRef.current = res.gifs.length;
        setHasMore(res.gifs.length >= PAGE);
      } catch {
        if (reqRef.current === myReq) {
          setErr(true);
          setGifs([]);
          setHasMore(false);
        }
      } finally {
        if (reqRef.current === myReq) setLoading(false);
      }
    }, query ? 350 : 0);
    return () => clearTimeout(timer);
  }, [q, fetchPage]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore) return;
    const myReq = reqRef.current;
    setLoadingMore(true);
    try {
      const res = await fetchPage(q.trim(), offsetRef.current);
      if (reqRef.current !== myReq) return;
      setGifs((prev) => [...prev, ...res.gifs]);
      offsetRef.current += res.gifs.length;
      setHasMore(res.gifs.length >= PAGE);
    } catch {
      /* mantengo i risultati già mostrati */
    } finally {
      if (reqRef.current === myReq) setLoadingMore(false);
    }
  }, [fetchPage, hasMore, loading, loadingMore, q]);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) loadMore();
  };

  const refreshing = loading && gifs.length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[85dvh] flex-col"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="pr-10">{t("comments.searchGif")}</DialogTitle>
        <DialogDescription className="sr-only">Powered by GIPHY</DialogDescription>
        <div className="field">
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={t("comments.searchGif")}
            placeholder={t("comments.searchGif")}
          />
          {refreshing && <Loader2 className="size-5 shrink-0 animate-spin" aria-hidden />}
        </div>
        <div className="min-h-40 flex-1 overflow-y-auto" onScroll={onScroll}>
          {loading && gifs.length === 0 ? (
            <div className="grid h-40 place-items-center">
              <Loader2 className="size-6 animate-spin text-accent" aria-hidden />
            </div>
          ) : gifs.length === 0 ? (
            <p className="py-10 text-center text-muted-foreground">
              {t(err ? "comments.giphyError" : "comments.noGif")}
            </p>
          ) : (
            <div className={`columns-2 gap-2 ${refreshing ? "opacity-50" : ""}`}>
              {gifs.map((g, i) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onSelect(g.url)}
                  aria-label={`GIF ${i + 1}`}
                  className="mb-2 block w-full overflow-hidden rounded-lg bg-surface-2"
                >
                  <img src={g.preview} alt="" loading="lazy" className="w-full" />
                </button>
              ))}
            </div>
          )}
          {loadingMore && <Loader2 className="mx-auto my-3 size-5 animate-spin" aria-hidden />}
        </div>
        <p className="text-center text-sm text-muted-foreground">Powered by GIPHY</p>
      </DialogContent>
    </Dialog>
  );
}
