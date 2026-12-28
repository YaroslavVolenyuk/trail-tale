import { useState, useRef, useCallback } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { supabase } from '@/shared/lib/supabase';
import { z } from 'zod';
import QRCode from 'qrcode';
import {
  useAdminQuest,
  useSaveClue,
  useUpdateQuest,
  type ARObjectType,
  type VerificationType,
} from '@/shared/lib/queries';

// ── Schema ────────────────────────────────────────────────────────────────────

const langKeys = ['uk', 'en', 'de'] as const;
type Lang = (typeof langKeys)[number];

const i18nField = z.object({ uk: z.string(), en: z.string(), de: z.string() });

// Error messages are translation keys from the admin namespace
const clueSchema = z
  .object({
    title: i18nField,
    text: i18nField, // maps to clues.content in DB
    hint: i18nField,
    verificationType: z.enum(['code', 'ar_checkpoint']),
    code: z.string().max(64),
    locationName: z.string(),
    lat: z
      .number({ invalid_type_error: 'ar.errLat' })
      .min(-90, 'ar.errLat')
      .max(90, 'ar.errLat')
      .nullable(),
    lng: z
      .number({ invalid_type_error: 'ar.errLng' })
      .min(-180, 'ar.errLng')
      .max(180, 'ar.errLng')
      .nullable(),
    arRadius: z.number().nullable().catch(null),
    arObjectType: z.enum(['number', 'text', 'image']),
    arNumber: z.string().max(12),
    arText: i18nField,
    arButtonLabel: i18nField,
    attemptsBeforeHint: z.number().int().min(1).max(20), // stored at quest level
  })
  .superRefine((v, ctx) => {
    const fail = (path: string, message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });

    if (v.verificationType === 'code') {
      if (!v.code.trim()) fail('code', 'ar.errCode');
      return;
    }
    if (v.lat === null) fail('lat', 'ar.errLat');
    if (v.lng === null) fail('lng', 'ar.errLng');
    if (v.arRadius === null || v.arRadius <= 0) fail('arRadius', 'ar.errRadius');
    if (v.arObjectType === 'number' && !v.arNumber.trim()) fail('arNumber', 'ar.errContent');
    if (v.arObjectType === 'text' && !langKeys.some((l) => v.arText[l].trim()))
      fail('arText', 'ar.errContent');
  });

type ClueForm = z.infer<typeof clueSchema>;

const emptyI18n = { uk: '', en: '', de: '' };
const DEFAULT_RADIUS_M = 20;

const toI18n = (map: Record<string, string> | null | undefined) => ({
  uk: map?.['uk'] ?? '',
  en: map?.['en'] ?? '',
  de: map?.['de'] ?? '',
});

/** Empty → null; accepts a decimal comma; anything else unparsable → NaN (rejected by zod). */
const parseNumber = (v: unknown): number | null => {
  if (typeof v === 'number' || v === null || v === undefined) return v ?? null;
  const text = String(v).trim();
  return text === '' ? null : Number(text.replace(',', '.'));
};

// ── Tiny icon helpers ─────────────────────────────────────────────────────────

function IconEyeOff() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 2l12 12M6.5 6.6A2 2 0 0 0 9.4 9.5M4 4.2C2.3 5.3 1 7 1 7s2.5 5 7 5c1.4 0 2.6-.4 3.7-1M7 3c.3 0 .7 0 1 .1C12 3.7 15 7 15 7s-.7 1.3-1.8 2.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconMap() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M7 1C4.79 1 3 2.79 3 5c0 3.25 4 8 4 8s4-4.75 4-8c0-2.21-1.79-4-4-4Z"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <circle cx="7" cy="5" r="1.5" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function IconImage() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="3" y="5" width="22" height="18" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="11" r="2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M3 19l5-5 4 4 4-5 6 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M2 3.5h10M5 3.5V2.5a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5v1M5.5 6v4M8.5 6v4M3 3.5l.5 8a.5.5 0 0 0 .5.5h6a.5.5 0 0 0 .5-.5l.5-8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

const BUCKET = 'clue-media';

/** Convert a File to WebP via canvas (max 1280px), return a Blob */
async function toWebp(file: File, maxPx = 1280): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas context unavailable'));
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Canvas toBlob failed'));
          }
        },
        'image/webp',
        0.85,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image load failed'));
    };
    img.src = url;
  });
}

interface MediaUploadProps {
  questId: string;
  clueId: string | undefined; // undefined = new clue not yet saved
  currentUrl: string | null;
  onUploaded: (path: string) => void;
  onRemoved: () => void;
}

function MediaUpload({ questId, clueId, currentUrl, onUploaded, onRemoved }: MediaUploadProps) {
  const { t } = useTranslation('admin');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const getPublicUrl = (path: string) =>
    supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

  const processFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        setUploadError('Only image files are accepted');
        return;
      }
      setUploading(true);
      setUploadError(null);
      try {
        const webp = await toWebp(file);
        // Use clueId if available, else a temp uuid so the path is stable
        const suffix = clueId ?? crypto.randomUUID();
        const path = `${questId}/${suffix}.webp`;
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, webp, { upsert: true, contentType: 'image/webp' });
        if (error) throw error;
        onUploaded(path);
      } catch (e) {
        setUploadError(e instanceof Error ? e.message : 'Upload failed');
      } finally {
        setUploading(false);
      }
    },
    [questId, clueId, onUploaded],
  );

  const handleFiles = (files: FileList | null) => {
    if (files?.[0]) void processFile(files[0]);
  };

  if (currentUrl) {
    return (
      <div className="relative overflow-hidden rounded-xl border border-adm-border">
        <img
          src={getPublicUrl(currentUrl)}
          alt="Clue media"
          className="h-[160px] w-full object-cover"
        />
        <button
          type="button"
          onClick={onRemoved}
          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-adm-text shadow transition-colors hover:bg-white"
          aria-label="Remove image"
        >
          <IconTrash />
        </button>
      </div>
    );
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={[
          'flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
          dragOver
            ? 'border-accent bg-accent/5 text-accent'
            : 'border-adm-border text-adm-muted hover:border-accent hover:text-accent',
          uploading ? 'pointer-events-none opacity-60' : '',
        ].join(' ')}
        aria-label={t('dropMedia')}
      >
        {uploading ? (
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        ) : (
          <IconImage />
        )}
        <p className="text-center text-[12px]">{uploading ? t('uploading') : t('dropMedia')}</p>
      </div>
      {uploadError && <p className="mt-1 text-[12px] text-danger">{uploadError}</p>}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => handleFiles(e.target.files)}
        aria-hidden="true"
      />
    </div>
  );
}

// ── Field components ──────────────────────────────────────────────────────────

function FormField({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wider text-adm-muted">
        {label}
      </label>
      {children}
      {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-adm-border">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={[
            'px-4 py-2 text-[13px] font-medium transition-colors',
            value === o.value
              ? 'bg-accent text-bg'
              : 'text-adm-muted hover:bg-adm-border/40 hover:text-adm-text',
          ].join(' ')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const inputCls =
  'w-full px-3.5 py-2.5 rounded-lg border border-adm-border bg-adm-bg text-adm-text text-[14px] outline-none focus:border-accent transition-colors placeholder:text-adm-placeholder';

const textareaCls =
  'w-full px-3.5 py-2.5 rounded-lg border border-adm-border bg-adm-bg text-adm-text text-[14px] outline-none focus:border-accent transition-colors placeholder:text-adm-placeholder resize-none';

// ── Print QR ──────────────────────────────────────────────────────────────────

async function openPrintQR({
  code,
  clueNumber,
  locationName,
  questTitle,
}: {
  code: string;
  clueNumber: number;
  locationName: string;
  questTitle: string;
}) {
  if (!code.trim()) return;
  const dataUrl = await QRCode.toDataURL(code, {
    width: 400,
    margin: 2,
    color: { dark: '#000000', light: '#ffffff' },
  });

  const win = window.open('', '_blank', 'width=600,height=700');
  if (!win) return;

  win.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>QR — Clue ${clueNumber}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, sans-serif; background: #fff; color: #000; }
    .page { width: 90mm; margin: 0 auto; padding: 10mm; text-align: center; }
    .quest { font-size: 11px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 6px; }
    .clue-num { font-size: 28px; font-weight: 700; margin-bottom: 2px; }
    .location { font-size: 13px; color: #444; margin-bottom: 12px; min-height: 18px; }
    img { width: 180px; height: 180px; display: block; margin: 0 auto 12px; }
    .code { font-family: monospace; font-size: 20px; font-weight: 700; letter-spacing: .15em; margin-bottom: 8px; }
    .hint { font-size: 11px; color: #888; }
    .divider { border: none; border-top: 1px dashed #ccc; margin: 12px 0; }
    @media print { body { -webkit-print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="page">
    <p class="quest">${questTitle}</p>
    <p class="clue-num">Clue ${clueNumber}</p>
    <p class="location">${locationName || '&nbsp;'}</p>
    <hr class="divider" />
    <img src="${dataUrl}" alt="QR code for ${code}" />
    <p class="code">${code}</p>
    <p class="hint">Scan or enter code manually</p>
  </div>
  <script>window.onload = () => { window.print(); }</script>
</body>
</html>`);
  win.document.close();
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ClueEditorPage() {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const { slug, clueId } = useParams<{ slug: string; clueId: string }>();

  const { data, isLoading } = useAdminQuest(slug ?? '');
  const saveClue = useSaveClue(slug ?? '');
  const updateQuest = useUpdateQuest(slug ?? '');

  const quest = data?.quest;
  // /clues/new creates an AR checkpoint; code clues are added from the clue list
  const isNew = clueId === 'new';
  const clue = clueId ? data?.clues.find((c) => c.id === clueId) : undefined;
  const isSavedAR = clue?.verification_type === 'ar_checkpoint';

  const [activeLang, setActiveLang] = useState<Lang>('en');
  const [codeVisible, setCodeVisible] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [locateState, setLocateState] = useState<'idle' | 'locating' | 'failed' | number>('idle');

  // Sync mediaUrl from loaded clue (only once on first load)
  const mediaInitialised = useRef(false);
  if (clue && !mediaInitialised.current) {
    mediaInitialised.current = true;
    void Promise.resolve().then(() => setMediaUrl(clue.media_url ?? null));
  }

  const langLabels: Record<Lang, string> = { uk: '🇺🇦 UA', en: '🇬🇧 EN', de: '🇦🇹 DE' };

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useForm<ClueForm>({
    resolver: zodResolver(clueSchema),
    // `values` re-syncs the form when clue loads (won't override dirty fields)
    values:
      quest && (clue || isNew)
        ? {
            title: toI18n(clue?.title),
            text: toI18n(clue?.content),
            hint: toI18n(clue?.hint),
            verificationType: isNew || isSavedAR ? 'ar_checkpoint' : 'code',
            // The random code of an AR clue is an implementation detail
            code: isSavedAR ? '' : (clue?.code ?? ''),
            locationName: clue?.location_name ?? '',
            lat: clue?.lat ?? null,
            lng: clue?.lng ?? null,
            arRadius: clue?.ar_config?.radius ?? DEFAULT_RADIUS_M,
            arObjectType: clue?.ar_config?.object_type ?? 'number',
            arNumber:
              clue?.ar_config?.object_type === 'number' ? (clue.ar_config.content?.en ?? '') : '',
            arText:
              clue?.ar_config?.object_type === 'text' ? toI18n(clue.ar_config.content) : emptyI18n,
            arButtonLabel: toI18n(clue?.ar_config?.button_label),
            attemptsBeforeHint: quest.attempts_before_hint,
          }
        : undefined,
    defaultValues: {
      title: emptyI18n,
      text: emptyI18n,
      hint: emptyI18n,
      verificationType: 'code',
      code: '',
      locationName: '',
      lat: null,
      lng: null,
      arRadius: DEFAULT_RADIUS_M,
      arObjectType: 'number',
      arNumber: '',
      arText: emptyI18n,
      arButtonLabel: emptyI18n,
      attemptsBeforeHint: 3,
    },
  });

  const attemptsValue = watch('attemptsBeforeHint');
  const verificationType = watch('verificationType');
  const arObjectType = watch('arObjectType');
  const isAR = verificationType === 'ar_checkpoint';
  const mediaDirty = mediaUrl !== (clue?.media_url ?? null);

  const fillMyLocation = () => {
    if (!('geolocation' in navigator)) {
      setLocateState('failed');
      return;
    }
    setLocateState('locating');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const options = { shouldDirty: true, shouldValidate: true };
        setValue('lat', Number(coords.latitude.toFixed(6)), options);
        setValue('lng', Number(coords.longitude.toFixed(6)), options);
        setLocateState(Math.round(coords.accuracy));
      },
      () => setLocateState('failed'),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };

  /** Google Maps copies "48.2082, 16.3738": split it over both fields. */
  const handleCoordsPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pair = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(
      e.clipboardData.getData('text'),
    );
    if (!pair) return;
    e.preventDefault();
    const options = { shouldDirty: true, shouldValidate: true };
    setValue('lat', Number(pair[1]), options);
    setValue('lng', Number(pair[2]), options);
  };

  const onSubmit = async (formData: ClueForm) => {
    if (!quest) return;
    setSaveError(null);
    const saveAsAR = formData.verificationType === 'ar_checkpoint';
    if (saveAsAR && formData.arObjectType === 'image' && !mediaUrl) {
      setSaveError(t('ar.errImage'));
      return;
    }
    const arContent = {
      number: { uk: formData.arNumber, en: formData.arNumber, de: formData.arNumber },
      text: formData.arText,
      image: null,
    }[formData.arObjectType];
    // AR clues need an unguessable code: check_clue_code would accept it
    const code = saveAsAR ? (isSavedAR && clue ? clue.code : crypto.randomUUID()) : formData.code;
    try {
      // Save clue fields (content = form's text field)
      await saveClue.mutateAsync({
        ...(clue?.id ? { id: clue.id } : {}),
        quest_id: quest.id,
        order: clue?.order ?? data?.clues.length ?? 0,
        title: formData.title,
        content: formData.text,
        hint: formData.hint,
        code,
        verification_type: formData.verificationType,
        ar_config: saveAsAR
          ? {
              radius: formData.arRadius ?? DEFAULT_RADIUS_M,
              object_type: formData.arObjectType,
              content: arContent,
              button_label: langKeys.some((l) => formData.arButtonLabel[l].trim())
                ? formData.arButtonLabel
                : null,
            }
          : null,
        location_name: formData.locationName || null,
        lat: formData.lat,
        lng: formData.lng,
        media_url: mediaUrl,
      });

      // attemptsBeforeHint lives at the quest level — save it if changed
      if (formData.attemptsBeforeHint !== quest.attempts_before_hint) {
        await updateQuest.mutateAsync({ attempts_before_hint: formData.attemptsBeforeHint });
      }

      navigate(`/admin/quests/${slug ?? ''}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    }
  };

  // The offending field may be in another language tab, so always say something
  const onInvalid = (invalid: FieldErrors<ClueForm>) => {
    const message = Object.values(invalid).find((e) => typeof e?.message === 'string')?.message;
    setSaveError(message ? t(String(message)) : 'Check the form');
  };
  const errorText = (key: string | undefined) => (key ? t(key) : undefined);

  // Completeness indicator: any empty field in a locale?
  const titleValues = watch('title');
  const textValues = watch('text');
  const incomplete = (l: Lang) => !titleValues[l]?.trim() || !textValues[l]?.trim();

  // ── Loading / error states ─────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="p-8">
        <div className="mb-6 h-5 w-48 animate-pulse rounded bg-adm-border" />
        <div className="flex gap-6">
          <div className="flex-[6] space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-[80px] animate-pulse rounded-lg bg-adm-border" />
            ))}
          </div>
          <div className="flex-[4] space-y-4">
            {[1, 2].map((i) => (
              <div key={i} className="h-[140px] animate-pulse rounded-xl bg-adm-border" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!quest) return <div className="p-8 text-adm-muted">Quest not found.</div>;
  if (clueId && !isNew && !clue) return <div className="p-8 text-adm-muted">Clue not found.</div>;

  const questTitle = (quest.title['en'] ?? quest.title['uk'] ?? slug) as string;
  const clueTitle = clue ? ((clue.title['en'] ?? clue.title['uk'] ?? '') as string) : 'New Clue';

  const isSaving = saveClue.isPending || updateQuest.isPending;

  return (
    <div className="p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 flex items-center gap-2 text-[13px] text-adm-muted">
        <Link to="/admin/quests" className="transition-colors hover:text-adm-text">
          {t('myQuests')}
        </Link>
        <span>›</span>
        <Link to={`/admin/quests/${slug ?? ''}`} className="transition-colors hover:text-adm-text">
          {questTitle}
        </Link>
        <span>›</span>
        <span className="font-medium text-adm-text">{clueTitle}</span>
      </nav>

      {/* Sticky action bar */}
      <div className="sticky top-0 z-10 mb-6 flex items-center justify-between border-b border-adm-border bg-adm-bg pb-4 pt-1">
        <h1 className="text-[18px] font-bold text-adm-text">{clueTitle}</h1>
        <div className="flex items-center gap-2">
          {saveError && <p className="mr-2 text-[12px] text-danger">{saveError}</p>}
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="h-[36px] rounded-btn border border-adm-border px-4 text-[13px] font-medium text-adm-muted transition-colors hover:bg-adm-border/60"
          >
            {t('discard')}
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit(onSubmit, onInvalid)()}
            disabled={!(isDirty || mediaDirty) || isSaving}
            className="h-[36px] rounded-btn bg-accent px-4 text-[13px] font-semibold text-bg transition-colors hover:bg-amber-400 disabled:opacity-40"
          >
            {isSaving ? '…' : t('saveChanges')}
          </button>
        </div>
      </div>

      {/* Two-column layout */}
      <div className="flex gap-6">
        {/* Left column — content (60%) */}
        <div className="min-w-0 flex-[6] space-y-5">
          {/* Language tabs */}
          <div className="flex border-b border-adm-border">
            {langKeys.map((l) => (
              <button
                key={l}
                onClick={() => setActiveLang(l)}
                className={[
                  '-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors',
                  activeLang === l
                    ? 'border-accent text-adm-text'
                    : 'border-transparent text-adm-muted hover:text-adm-text',
                ].join(' ')}
              >
                {langLabels[l]}
                {incomplete(l) && (
                  <span
                    className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-400"
                    title="Incomplete"
                  />
                )}
              </button>
            ))}
          </div>

          {/* Title */}
          <FormField label={t('clueTitle')} error={errors.title?.[activeLang]?.message}>
            <input
              {...register(`title.${activeLang}`)}
              placeholder={`Title (${activeLang})`}
              className={inputCls}
            />
          </FormField>

          {/* Text */}
          <FormField label={t('clueText')} error={errors.text?.[activeLang]?.message}>
            <textarea
              {...register(`text.${activeLang}`)}
              rows={4}
              placeholder={`Clue text (${activeLang})`}
              className={textareaCls}
            />
          </FormField>

          {/* Hint */}
          <div className="overflow-hidden rounded-xl border border-adm-border">
            <div className="flex items-center border-b border-adm-border bg-adm-sidebar px-4 py-2.5">
              <span className="flex-1 text-[12px] font-semibold uppercase tracking-wider text-adm-muted">
                {t('hint')}
              </span>
            </div>
            <div className="bg-amber-50/50 p-4">
              <textarea
                {...register(`hint.${activeLang}`)}
                rows={2}
                placeholder={`Hint (${activeLang}) — optional`}
                className={[textareaCls, 'bg-transparent'].join(' ')}
              />
            </div>
          </div>

          {/* Verification type */}
          <FormField label={t('ar.verification')}>
            <SegmentedControl<VerificationType>
              value={verificationType}
              options={[
                { value: 'code', label: t('ar.typeCode') },
                { value: 'ar_checkpoint', label: t('ar.typeAr') },
              ]}
              onChange={(v) => setValue('verificationType', v, { shouldDirty: true })}
            />
          </FormField>

          {isAR ? (
            <div className="space-y-5 rounded-xl border border-adm-border p-4">
              {/* Coordinates */}
              <div>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('ar.latitude')} error={errorText(errors.lat?.message)}>
                    <input
                      {...register('lat', { setValueAs: parseNumber })}
                      inputMode="text"
                      autoComplete="off"
                      placeholder="48.2082"
                      onPaste={handleCoordsPaste}
                      className={inputCls}
                    />
                  </FormField>
                  <FormField label={t('ar.longitude')} error={errorText(errors.lng?.message)}>
                    <input
                      {...register('lng', { setValueAs: parseNumber })}
                      inputMode="text"
                      autoComplete="off"
                      placeholder="16.3738"
                      onPaste={handleCoordsPaste}
                      className={inputCls}
                    />
                  </FormField>
                </div>
                <p className="mt-1.5 text-[11px] text-adm-muted">{t('ar.pasteHint')}</p>
                <div className="mt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={fillMyLocation}
                    disabled={locateState === 'locating'}
                    className="flex h-[36px] items-center gap-2 rounded-btn border border-adm-border px-4 text-[13px] font-medium text-adm-text transition-colors hover:border-accent hover:text-accent disabled:opacity-40"
                  >
                    <IconMap />
                    {t(locateState === 'locating' ? 'ar.locating' : 'ar.useMyLocation')}
                  </button>
                  <p className="text-[12px] text-adm-muted" aria-live="polite">
                    {typeof locateState === 'number' && t('ar.locatedAccuracy', { m: locateState })}
                    {locateState === 'failed' && (
                      <span className="text-danger">{t('ar.locationFailed')}</span>
                    )}
                  </p>
                </div>
              </div>

              {/* Radius */}
              <div>
                <FormField label={t('ar.radius')} error={errorText(errors.arRadius?.message)}>
                  <input
                    {...register('arRadius', { setValueAs: parseNumber })}
                    inputMode="decimal"
                    autoComplete="off"
                    className={[inputCls, 'max-w-[120px]'].join(' ')}
                  />
                </FormField>
                <p className="mt-1.5 text-[11px] text-adm-muted">{t('ar.radiusHint')}</p>
              </div>

              {/* Object */}
              <FormField label={t('ar.object')}>
                <SegmentedControl<ARObjectType>
                  value={arObjectType}
                  options={[
                    { value: 'number', label: t('ar.number') },
                    { value: 'text', label: t('ar.text') },
                    { value: 'image', label: t('ar.image') },
                  ]}
                  onChange={(v) => setValue('arObjectType', v, { shouldDirty: true })}
                />
              </FormField>
              {arObjectType === 'number' && (
                <FormField
                  label={t('ar.numberContent')}
                  error={errorText(errors.arNumber?.message)}
                >
                  <input
                    {...register('arNumber')}
                    autoComplete="off"
                    placeholder="7"
                    className={[inputCls, 'max-w-[160px]'].join(' ')}
                  />
                </FormField>
              )}
              {arObjectType === 'text' && (
                <FormField
                  label={t('ar.textContent', { lang: activeLang })}
                  error={errorText(errors.arText?.message)}
                >
                  <input
                    key={activeLang}
                    {...register(`arText.${activeLang}`)}
                    maxLength={80}
                    className={inputCls}
                  />
                </FormField>
              )}
              {arObjectType === 'image' && (
                <p className="text-[12px] text-adm-muted">{t('ar.imageHint')}</p>
              )}

              <FormField label={t('ar.buttonLabel', { lang: activeLang })}>
                <input
                  key={activeLang}
                  {...register(`arButtonLabel.${activeLang}`)}
                  maxLength={30}
                  className={inputCls}
                />
              </FormField>
            </div>
          ) : (
            <>
              {/* Secret code */}
              <FormField label={t('secretCode')} error={errorText(errors.code?.message)}>
                <div className="relative">
                  <input
                    {...register('code')}
                    type={codeVisible ? 'text' : 'password'}
                    placeholder="••••••"
                    autoComplete="off"
                    className={[inputCls, 'pr-10 font-mono tracking-[0.15em]'].join(' ')}
                  />
                  <button
                    type="button"
                    onClick={() => setCodeVisible((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-adm-muted transition-colors hover:text-adm-text"
                    aria-label={codeVisible ? 'Hide code' : 'Show code'}
                  >
                    <IconEyeOff />
                  </button>
                </div>
              </FormField>

              {/* Print QR */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const code = watch('code');
                    const locationName = watch('locationName');
                    void openPrintQR({
                      code,
                      clueNumber: (clue?.order ?? 0) + 1,
                      locationName,
                      questTitle,
                    });
                  }}
                  disabled={!watch('code').trim()}
                  className="flex h-[36px] items-center gap-2 rounded-btn border border-adm-border px-4 text-[13px] font-medium text-adm-text transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                    <rect
                      x="1"
                      y="4"
                      width="12"
                      height="7"
                      rx="1.5"
                      stroke="currentColor"
                      strokeWidth="1.3"
                    />
                    <path
                      d="M3.5 4V2.5A.5.5 0 0 1 4 2h6a.5.5 0 0 1 .5.5V4"
                      stroke="currentColor"
                      strokeWidth="1.3"
                    />
                    <rect
                      x="3.5"
                      y="7"
                      width="7"
                      height="4"
                      rx=".5"
                      fill="currentColor"
                      opacity=".25"
                    />
                    <rect
                      x="3.5"
                      y="7"
                      width="7"
                      height="4"
                      rx=".5"
                      stroke="currentColor"
                      strokeWidth="1.3"
                    />
                  </svg>
                  Print QR
                </button>
                <p className="text-[11px] text-adm-muted">Opens print-ready page with QR code</p>
              </div>
            </>
          )}
        </div>

        {/* Right column — meta (40%) */}
        <div className="min-w-0 flex-[4] space-y-4">
          {/* Location card */}
          <div className="rounded-xl border border-adm-border bg-adm-sidebar p-4">
            <p className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-adm-muted">
              Location
            </p>
            <input
              {...register('locationName')}
              placeholder={t('locationName')}
              className={[inputCls, 'mb-3'].join(' ')}
            />
            {/* Map placeholder */}
            <div className="relative h-[120px] overflow-hidden rounded-lg">
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-emerald-100 to-teal-200">
                <div
                  className="absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(0deg,transparent,transparent 19px,#0001 19px,#0001 20px),repeating-linear-gradient(90deg,transparent,transparent 19px,#0001 19px,#0001 20px)',
                  }}
                />
                <div className="relative text-center text-emerald-700">
                  <IconMap />
                  <p className="mt-1 text-[11px]">Map placeholder</p>
                </div>
              </div>
            </div>
            <button className="mt-2 text-[12px] font-medium text-accent hover:underline">
              Change on map →
            </button>
          </div>

          {/* Attempts before hint — stored at quest level */}
          <div className="rounded-xl border border-adm-border bg-adm-sidebar p-4">
            <p className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-adm-muted">
              {t('attemptsBeforeHint')}
            </p>
            <p className="mb-3 text-[11px] text-adm-muted">Applies to all clues in this quest</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  setValue('attemptsBeforeHint', Math.max(1, attemptsValue - 1), {
                    shouldDirty: true,
                  })
                }
                className="h-9 w-9 rounded-lg border border-adm-border text-xl font-light text-adm-text transition-colors hover:bg-adm-border/60"
                aria-label="Decrease"
              >
                −
              </button>
              <span className="w-8 text-center text-[22px] font-bold text-adm-text">
                {attemptsValue}
              </span>
              <button
                type="button"
                onClick={() =>
                  setValue('attemptsBeforeHint', Math.min(20, attemptsValue + 1), {
                    shouldDirty: true,
                  })
                }
                className="h-9 w-9 rounded-lg border border-adm-border text-xl font-light text-adm-text transition-colors hover:bg-adm-border/60"
                aria-label="Increase"
              >
                +
              </button>
            </div>
          </div>

          {/* Media upload */}
          <div className="rounded-xl border border-adm-border bg-adm-sidebar p-4">
            <p className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-adm-muted">
              {t('media')}
            </p>
            <MediaUpload
              questId={quest.id}
              clueId={clue?.id}
              currentUrl={mediaUrl}
              onUploaded={(path) => setMediaUrl(path)}
              onRemoved={() => setMediaUrl(null)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
