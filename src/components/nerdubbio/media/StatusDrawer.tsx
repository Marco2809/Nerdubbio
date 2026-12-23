import { useState, type ReactNode } from "react";
import { Check, Heart, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { useI18n } from "@/lib/i18n";
import type { UserMediaEntry, UserStatus } from "@/lib/user-store";

const STATUSES: UserStatus[] = ["plan_to_watch", "watching", "completed", "paused", "dropped"];

/** Dove sta il titolo nella libreria: stato, preferito, rimozione. */
export function StatusDrawer({
  title,
  entry,
  onStatus,
  onFavorite,
  onRemove,
  children,
}: {
  title: string;
  entry: UserMediaEntry | undefined;
  onStatus: (status: UserStatus) => void;
  onFavorite: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const favorite = !!entry?.favorite;

  return (
    <>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger asChild>{children}</DrawerTrigger>
        <DrawerContent>
          <div className="mx-auto w-full max-w-md overflow-y-auto px-4 pt-5 pb-8">
            <DrawerTitle className="text-[2.2rem]">{t("media.statusTitle")}</DrawerTitle>
            <DrawerDescription className="mt-1 mb-4 text-base">{title}</DrawerDescription>
            <div className="entries">
              {STATUSES.map((status) => {
                const active = entry?.status === status;
                return (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setOpen(false);
                      if (!active) onStatus(status);
                    }}
                  >
                    <span className="flex-1">{t(`status.${status}`)}</span>
                    {active && <Check className="size-6 text-neon" strokeWidth={3} aria-hidden />}
                  </button>
                );
              })}
            </div>
            <div className="entries mt-3">
              <button type="button" aria-pressed={favorite} onClick={onFavorite}>
                <span className="flex-1">{t("status.favorite")}</span>
                <Heart
                  className={favorite ? "size-6 fill-primary text-primary" : "size-6 text-accent"}
                  aria-hidden
                />
              </button>
              {entry && (
                <button
                  type="button"
                  className="text-destructive"
                  onClick={() => {
                    setOpen(false);
                    setConfirming(true);
                  }}
                >
                  <span className="flex-1">{t("media.removeFromLibrary")}</span>
                  <Trash2 className="size-6" aria-hidden />
                </button>
              )}
            </div>
          </div>
        </DrawerContent>
      </Drawer>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("media.removeTitle", { title })}</AlertDialogTitle>
            <AlertDialogDescription>{t("media.removeDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={onRemove}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("media.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
