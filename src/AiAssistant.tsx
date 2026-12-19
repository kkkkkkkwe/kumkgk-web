import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Calculator,
  Calendar,
  Check,
  Copy,
  FileText,
  ImagePlus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export type AiMode = 'schedule' | 'solve' | 'summary' | 'quiz';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: AiMode;
  hasImage?: boolean;
  createdAt: number;
}

interface AttachedImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string;
  previewUrl: string;
  sizeKb: number;
}

const HISTORY_KEY = 'kgk_ai_history_v1';
const MAX_STORED_MESSAGES = 20;

const MODES: Array<{
  id: AiMode;
  label: string;
  Icon: React.ElementType;
  placeholder: string;
  hint: string;
  prompts: string[];
}> = [
  {
    id: 'schedule',
    label: 'Расписание',
    Icon: Calendar,
    placeholder: 'Спросите про пары, кабинеты или перемены…',
    hint: 'Отвечает по актуальному расписанию и свободным аудиториям',
    prompts: [
      'Сделай краткую сводку моего дня',
      'Какие кабинеты сейчас свободны?',
      'Есть ли переходы между корпусами?',
      'Когда закончится учебный день?',
    ],
  },
  {
    id: 'solve',
    label: 'Задачи',
    Icon: Calculator,
    placeholder: 'Введите условие задачи или прикрепите фото…',
    hint: 'Пошаговое решение по фото доски, тетради или тексту',
    prompts: [
      'Реши задачу с фото пошагово',
      'Объясни решение простыми словами',
      'Проверь, нет ли ошибки в решении',
    ],
  },
  {
    id: 'summary',
    label: 'Конспект',
    Icon: FileText,
    placeholder: 'Вставьте текст конспекта или прикрепите фото…',
    hint: 'Сокращает длинные лекции и фото записей в тезисы',
    prompts: [
      'Сократи конспект в главные тезисы',
      'Выдели определения и формулы',
      'Сделай короткий план лекции',
    ],
  },
  {
    id: 'quiz',
    label: 'Шпаргалка',
    Icon: BookOpen,
    placeholder: 'Вставьте тему, конспект или фото для подготовки…',
    hint: 'Делает короткую шпаргалку и вопросы для самопроверки',
    prompts: [
      'Сделай шпаргалку и 5 вопросов с ответами',
      'Составь тест по этому конспекту',
    ],
  },
];

function readHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ChatMessage => {
        if (!item || typeof item !== 'object') return false;
        const m = item as Record<string, unknown>;
        return (
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          (m.mode === 'schedule' || m.mode === 'solve' || m.mode === 'summary' || m.mode === 'quiz') &&
          typeof m.createdAt === 'number'
        );
      })
      .slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

function saveHistory(messages: ChatMessage[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
  } catch {
    // Ignore storage quota errors
  }
}

async function compressImageToBase64(file: File): Promise<AttachedImage> {
  if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type)) {
    throw new Error('Выберите фото в формате JPEG, PNG или WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Файл слишком большой (максимум 15 МБ).');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось прочитать изображение.'));
      el.src = bitmapUrl;
    });

    const maxSide = 1280;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не поддерживает сжатие фото.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (dataUrl.length > 1_800_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) throw new Error('Не удалось подготовить фото.');
    const approxBytes = Math.floor((base64.length * 3) / 4);
    if (approxBytes > 1_500_000) {
      throw new Error('Фото слишком тяжёлое даже после сжатия. Попробуйте обрезать его.');
    }

    return {
      mimeType: 'image/jpeg',
      data: base64,
      previewUrl: dataUrl,
      sizeKb: Math.max(1, Math.round(approxBytes / 1024)),
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="rounded-md bg-soft px-1.5 py-0.5 font-mono text-[13px]">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function SafeMarkdown({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g).filter(Boolean);
  return (
    <div className="space-y-2 text-[14.5px] leading-relaxed break-words">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '').trimEnd();
          return (
            <pre
              key={bIdx}
              className="overflow-x-auto rounded-xl bg-soft p-3 font-mono text-[12.5px] leading-snug"
            >
              <code>{inner}</code>
            </pre>
          );
        }

        const lines = block.split('\n');
        const nodes: React.ReactNode[] = [];
        let listItems: string[] = [];
        let ordered = false;

        const flushList = (key: string) => {
          if (listItems.length === 0) return;
          const Tag = ordered ? 'ol' : 'ul';
          nodes.push(
            <Tag
              key={key}
              className={ordered ? 'ml-5 list-decimal space-y-1' : 'ml-5 list-disc space-y-1'}
            >
              {listItems.map((item, idx) => (
                <li key={idx}>{renderInline(item)}</li>
              ))}
            </Tag>,
          );
          listItems = [];
        };

        lines.forEach((rawLine, idx) => {
          const line = rawLine.trim();
          if (!line) {
            flushList(`list-${bIdx}-${idx}`);
            return;
          }
          const hMatch = /^#{1,3}\s+(.+)$/.exec(line);
          if (hMatch) {
            flushList(`list-${bIdx}-${idx}`);
            nodes.push(
              <h4 key={`h-${bIdx}-${idx}`} className="pt-1 font-semibold">
                {renderInline(hMatch[1])}
              </h4>,
            );
            return;
          }
          const ulMatch = /^[-*•]\s+(.+)$/.exec(line);
          if (ulMatch) {
            if (listItems.length > 0 && ordered) flushList(`list-${bIdx}-${idx}`);
            ordered = false;
            listItems.push(ulMatch[1]);
            return;
          }
          const olMatch = /^\d+[.)]\s+(.+)$/.exec(line);
          if (olMatch) {
            if (listItems.length > 0 && !ordered) flushList(`list-${bIdx}-${idx}`);
            ordered = true;
            listItems.push(olMatch[1]);
            return;
          }
          flushList(`list-${bIdx}-${idx}`);
          nodes.push(<p key={`p-${bIdx}-${idx}`}>{renderInline(line)}</p>);
        });
        flushList(`list-${bIdx}-end`);

        return <React.Fragment key={bIdx}>{nodes}</React.Fragment>;
      })}
    </div>
  );
}

export function AiAssistant({
  scheduleContext,
  entityLabel,
}: {
  scheduleContext: string;
  entityLabel: string;
}) {
  const [mode, setMode] = useState<AiMode>('schedule');
  const [messages, setMessages] = useState<ChatMessage[]>(() => readHistory());
  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<AttachedImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    saveHistory(messages);
  }, [messages]);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, loading]);

  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0];

  const handleFileChange = async (file?: File) => {
    if (!file) return;
    setError('');
    setPhotoBusy(true);
    try {
      const prepared = await compressImageToBase64(file);
      setAttachedImage(prepared);
      if (mode === 'schedule') setMode('solve');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось обработать фото.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if ((!text && !attachedImage) || loading) return;

    const imageToSend = attachedImage;
    const promptText = text || 'Разбери это фото.';

    setError('');
    setLoading(true);
    setInput('');
    setAttachedImage(null);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: promptText,
      mode,
      hasImage: Boolean(imageToSend),
      createdAt: Date.now(),
    };

    const nextHistory = messages
      .filter((m) => m.mode === mode)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg].slice(-MAX_STORED_MESSAGES));

    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          message: promptText,
          scheduleContext: mode === 'schedule' ? scheduleContext : undefined,
          history: nextHistory,
          image: imageToSend
            ? { mimeType: imageToSend.mimeType, data: imageToSend.data }
            : undefined,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || `Ошибка сервера (${res.status}).`);
      }

      const botMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.reply,
        mode,
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, botMsg].slice(-MAX_STORED_MESSAGES));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось связаться с ИИ-помощником.');
      if (!overrideText) setInput(text);
      if (imageToSend) setAttachedImage(imageToSend);
    } finally {
      setLoading(false);
    }
  };

  const copyReply = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? '' : prev)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const clearHistory = () => {
    setMessages([]);
    setError('');
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="page-title flex items-center gap-2">
            ИИ-помощник
            <Sparkles className="h-5 w-5 text-green" />
          </h1>
          <p className="mt-0.5 text-[13px] text-mute">
            {mode === 'schedule' && entityLabel ? `Контекст: ${entityLabel}` : activeMode.hint}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            onClick={clearHistory}
            className="chip !min-h-9 !px-3 text-[13px]"
            aria-label="Очистить историю"
          >
            <Trash2 className="h-4 w-4" />
            Очистить
          </button>
        )}
      </div>

      <div className="scroll-x -mx-4 flex gap-2 px-4">
        {MODES.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => {
              setMode(id);
              setError('');
            }}
            className="chip"
            aria-pressed={mode === id}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      <div className="scroll-x -mx-4 flex gap-2 px-4">
        {activeMode.prompts.map((prompt) => (
          <button
            key={prompt}
            onClick={() => void sendMessage(prompt)}
            disabled={loading}
            className="min-h-9 shrink-0 rounded-xl bg-green-soft px-3 text-[13px] font-medium text-green transition-opacity active:opacity-80 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      <div className="space-y-2.5">
        {messages.length === 0 && !loading && (
          <div className="card p-4">
            <p className="text-[15px] font-semibold">Чем помочь?</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-mute">
              Отвечаю по расписанию и свободным аудиториям, решаю задачи пошагово, сокращаю
              конспекты и разбираю фото тетради или доски.
            </p>
          </div>
        )}

        {messages.map((m) => (
          <article
            key={m.id}
            className={
              m.role === 'user'
                ? 'ml-8 rounded-[18px] bg-green px-4 py-3 text-[14.5px] leading-relaxed text-[var(--on-green)]'
                : 'card mr-2 p-4'
            }
          >
            {m.role === 'user' ? (
              <div>
                {m.hasImage && (
                  <span className="mb-1 inline-flex items-center gap-1 rounded-lg bg-white/20 px-2 py-0.5 text-xs font-medium">
                    <ImagePlus className="h-3.5 w-3.5" />
                    Фото прикреплено
                  </span>
                )}
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
              </div>
            ) : (
              <div>
                <div className="mb-2 flex items-center justify-between gap-2 text-xs text-mute">
                  <span className="inline-flex items-center gap-1 font-medium text-green">
                    <Sparkles className="h-3.5 w-3.5" />
                    Gemini
                  </span>
                  <button
                    onClick={() => void copyReply(m.id, m.text)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-mute hover:bg-soft"
                  >
                    {copiedId === m.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-green" />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Копировать
                      </>
                    )}
                  </button>
                </div>
                <SafeMarkdown text={m.text} />
              </div>
            )}
          </article>
        ))}

        {loading && (
          <div className="card mr-8 flex items-center gap-2.5 p-4 text-sm text-mute" role="status">
            <Sparkles className="h-4 w-4 animate-pulse text-green" />
            Готовлю ответ…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <p className="rounded-2xl bg-alert-soft px-4 py-2.5 text-sm text-alert" role="alert">
          {error}
        </p>
      )}

      <div className="card p-3">
        {attachedImage && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-soft p-2">
            <img
              src={attachedImage.previewUrl}
              alt="Прикреплённое фото"
              className="h-12 w-12 rounded-lg object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">Фото готово к отправке</div>
              <div className="text-xs text-mute">Сжато до {attachedImage.sizeKb} КБ</div>
            </div>
            <button
              onClick={() => setAttachedImage(null)}
              className="icon-btn bg-card"
              aria-label="Убрать фото"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendMessage();
            }
          }}
          rows={2}
          maxLength={8000}
          placeholder={activeMode.placeholder}
          aria-label="Сообщение ИИ-помощнику"
          className="w-full resize-none bg-transparent text-[15px] leading-snug outline-none placeholder:text-mute"
        />

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleFileChange(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={photoBusy || loading}
              className="chip !min-h-10 !px-3 text-[13px]"
              aria-label="Прикрепить фото"
            >
              <ImagePlus className="h-4 w-4" />
              {photoBusy ? 'Сжатие…' : 'Фото'}
            </button>
            <span className="text-xs text-mute">
              {input.length > 0 ? `${input.length}/8000` : 'Shift+Enter — новая строка'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void sendMessage()}
            disabled={loading || (!input.trim() && !attachedImage)}
            className="btn-primary !min-h-10 !px-4"
            aria-label="Отправить"
          >
            <Send className="h-4 w-4" />
            Отправить
          </button>
        </div>
      </div>
    </div>
  );
}
