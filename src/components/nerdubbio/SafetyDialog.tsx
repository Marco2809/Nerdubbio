import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/nerdubbio/ConfirmDialog";
import { personName } from "@/components/nerdubbio/PersonRow";
import { useI18n } from "@/lib/i18n";
import {
  BLOCKS_KEY,
  moderationApi,
  refreshPeople,
  REPORT_REASONS,
  type ReportKind,
  type ReportReason,
} from "@/lib/php/moderation-client";
import { toast } from "@/lib/toast";
import "./tonight.css";

/** Segnala un commento o un profilo, oppure blocca chi l'ha scritto. */
export function SafetyDialog({
  kind,
  target,
  person,
  onDone,
  children,
}: {
  kind: ReportKind;
  /** L'id del commento, oppure il nome utente del profilo. */
  target: string;
  person: { handle: string; display_name: string | null };
  onDone?: () => void;
  /** Il bottone che apre il dialogo. */
  children: ReactNode;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const name = personName(person);
  const trigger = useRef<HTMLButtonElement>(null);
  // Dopo l'esito chi ha aperto il dialogo può essere sparito: il focus va alla sezione che lo conteneva.
  const home = useRef<HTMLElement | null>(null);

  const finish = () => {
    home.current = trigger.current?.closest<HTMLElement>("[data-focus-home]") ?? null;
    setOpen(false);
    setReason(null);
    setNote("");
    onDone?.();
    refreshPeople(qc);
  };
  const onError = (e: Error) => toast.error(e.message);

  const report = useMutation({
    mutationFn: (why: ReportReason) => moderationApi.report(kind, target, why, note.trim()),
    onSuccess: () => {
      toast.success(t("safety.sent"), {
        description: t(kind === "comment" ? "safety.sentComment" : "safety.sentProfile"),
      });
      finish();
    },
    onError,
  });
  const block = useMutation({
    mutationFn: () => moderationApi.block(person.handle),
    onSuccess: (blocks) => {
      qc.setQueryData(BLOCKS_KEY, blocks);
      toast.success(t("safety.blockDone"));
      finish();
    },
    onError,
  });
  const busy = report.isPending || block.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason) report.mutate(reason);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild ref={trigger}>
        {children}
      </DialogTrigger>
      <DialogContent
        className="grid-cols-[minmax(0,1fr)]"
        onCloseAutoFocus={(e) => {
          if (!home.current) return;
          e.preventDefault();
          home.current.focus({ preventScroll: true });
          home.current = null;
        }}
      >
        <DialogTitle className="pr-12">{t("safety.title")}</DialogTitle>
        <DialogDescription>
          {t(kind === "comment" ? "safety.askComment" : "safety.askProfile")}
        </DialogDescription>
        <form onSubmit={submit} className="grid gap-3">
          <fieldset
            aria-label={t(kind === "comment" ? "safety.askComment" : "safety.askProfile")}
            className="entries bg-background"
          >
            {REPORT_REASONS.filter((r) => kind === "comment" || r !== "spoiler").map((r) => (
              <label key={r} className="cursor-pointer">
                <span className="flex-1">{t(`safety.${r}`)}</span>
                <input
                  type="radio"
                  name="reason"
                  value={r}
                  checked={reason === r}
                  onChange={() => setReason(r)}
                  className="size-6 shrink-0 cursor-pointer appearance-none rounded-full border-2 border-accent bg-background checked:border-[7px] checked:border-primary"
                />
              </label>
            ))}
          </fieldset>
          {reason && (
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              aria-label={t("safety.note")}
              placeholder={t("safety.note")}
              className="field"
            />
          )}
          <button type="submit" disabled={!reason || busy} className="btn-main">
            {report.isPending && <Loader2 className="animate-spin" aria-hidden />}
            {t("safety.send")}
          </button>
        </form>
        <div className="border-t border-border pt-4">
          <p className="leading-snug text-muted-foreground">{t("safety.blockHint")}</p>
          <ConfirmDialog
            title={t("safety.blockTitle", { name })}
            text={t("safety.blockText")}
            confirm={t("safety.blockConfirm")}
            onConfirm={() => block.mutate()}
          >
            <button type="button" disabled={busy} className="btn-line mt-3 text-destructive">
              {block.isPending && <Loader2 className="animate-spin" aria-hidden />}
              <span className="truncate">{t("safety.block", { name })}</span>
            </button>
          </ConfirmDialog>
        </div>
      </DialogContent>
    </Dialog>
  );
}
