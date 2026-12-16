import { useCallback, useEffect, useState } from 'react';

const BG_IMAGE_KEY = 'kgk_custom_bg_image_v1';
const BG_DIM_KEY = 'kgk_custom_bg_dim_v1';
const BG_BLUR_KEY = 'kgk_custom_bg_blur_v1';

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_DIMENSION_PX = 1600;

function readBoundedNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  } catch {
    return fallback;
  }
}

function readStoredBg(): string | null {
  try {
    const val = localStorage.getItem(BG_IMAGE_KEY);
    if (!val || !val.startsWith('data:image/jpeg;base64,') && !val.startsWith('data:image/png;base64,') && !val.startsWith('data:image/webp;base64,')) {
      return null;
    }
    return val;
  } catch {
    return null;
  }
}

async function compressImageToDataUrl(file: File): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Файл слишком большой (максимум 20 МБ)');
  }
  const type = file.type.toLowerCase();
  if (type && !ALLOWED_IMAGE_MIME.has(type)) {
    throw new Error('Выберите изображение (JPG, PNG или WebP)');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('Некорректные размеры изображения');
    }

    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Браузер не поддерживает обработку изображения');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    if (dataUrl.length > 2_400_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function useCustomBackground() {
  const [bgImage, setBgImage] = useState<string | null>(() => readStoredBg());
  const [bgDim, setBgDim] = useState<number>(() => readBoundedNumber(BG_DIM_KEY, 62, 15, 92));
  const [bgBlur, setBgBlur] = useState<number>(() => readBoundedNumber(BG_BLUR_KEY, 2, 0, 16));
  const [bgError, setBgError] = useState('');
  const [bgProcessing, setBgProcessing] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(BG_DIM_KEY, String(bgDim));
    } catch {
      // ignore
    }
  }, [bgDim]);

  useEffect(() => {
    try {
      localStorage.setItem(BG_BLUR_KEY, String(bgBlur));
    } catch {
      // ignore
    }
  }, [bgBlur]);

  const handleSelectBgFile = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    setBgError('');
    setBgProcessing(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      localStorage.setItem(BG_IMAGE_KEY, dataUrl);
      setBgImage(dataUrl);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'QuotaExceededError') {
        setBgError('Недостаточно места в хранилище браузера для этого фото');
      } else {
        setBgError(err instanceof Error ? err.message : 'Не удалось установить фон');
      }
    } finally {
      setBgProcessing(false);
    }
  }, []);

  const clearBackground = useCallback(() => {
    setBgError('');
    try {
      localStorage.removeItem(BG_IMAGE_KEY);
    } catch {
      // ignore
    }
    setBgImage(null);
  }, []);

  return {
    bgImage,
    bgDim,
    setBgDim,
    bgBlur,
    setBgBlur,
    bgError,
    bgProcessing,
    handleSelectBgFile,
    clearBackground,
  };
}
