import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";
import { libraryApi } from "@/lib/php/library-client";
import { toast } from "@/lib/toast";
import { mergeLibraryPatch } from "@/lib/user-store";

/** Note private su un titolo in libreria, salvate sul server. */
export function Notes({ entryId, initial }: { entryId: string; initial: string }) {
  const { t } = useI18n();
  const id = useId();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      mergeLibraryPatch(queryClient, await libraryApi.setNotes(entryId, value.trim()));
      toast.success(t("media.notesSaved"));
    } catch {
      toast.error(t("media.notesError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-9">
      <h2 className="mb-2 text-[1.9rem]">
        <label htmlFor={id}>{t("media.notesTitle")}</label>
      </h2>
      <textarea
        id={id}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={3}
        maxLength={1000}
        placeholder={t("media.notesPlaceholder")}
        className="field"
      />
      {value.trim() !== initial.trim() && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="btn-line mt-3"
        >
          {t("media.notesSave")}
        </button>
      )}
    </section>
  );
}
