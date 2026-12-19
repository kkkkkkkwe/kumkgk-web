import { GoogleGenAI } from '@google/genai';

export const AI_MODES = ['schedule', 'solve', 'summary', 'quiz', 'notice', 'chat'] as const;
export type AiMode = (typeof AI_MODES)[number];

export interface AiHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiImagePayload {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string;
}

export interface AiRequestInput {
  mode: AiMode;
  message: string;
  scheduleContext?: string;
  history?: AiHistoryItem[];
  image?: AiImagePayload;
}

export interface AiResult {
  reply: string;
  model: string;
}

export class AiServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
  }
}

const PRIMARY_MODEL = 'gemini-helium';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_MESSAGE_CHARS = 8000;
const MAX_CONTEXT_CHARS = 6000;
const MAX_HISTORY_ITEMS = 8;
const MAX_HISTORY_TEXT_CHARS = 4000;
const MAX_IMAGE_BYTES = 1_500_000;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const SYSTEM_INSTRUCTIONS: Record<AiMode, string> = {
  schedule: [
    'Ты — дружелюбный ИИ-помощник студенческого приложения расписания КГК.',
    'Отвечай строго на русском языке, кратко, чётко и по делу.',
    'Используй переданный контекст актуального расписания как единственный источник фактов о парах, преподавателях, кабинетах, корпусах и звонках.',
    'Никогда не выдумывай пары, аудитории или фамилии, которых нет в контексте. Если данных недостаточно — честно скажи об этом.',
  ].join(' '),
  solve: [
    'Ты — терпеливый преподаватель-репетитор для студентов колледжа КГК.',
    'Отвечай на русском языке. Решай задачи (математика, физика, информатика, химия и др.) пошагово и понятно.',
    'Если прикреплено фото условия — сначала кратко перепиши условие, затем дай решение по шагам и выдели **Ответ:** в конце.',
    'Если условие неразборчиво или неполное, укажи, что именно нужно уточнить.',
  ].join(' '),
  summary: [
    'Ты — помощник для учёбы в колледже КГК. Твоя задача — превращать длинный конспект или фото тетради в понятную, короткую выжимку.',
    'Отвечай на русском языке. Структура: краткая суть (1–2 предложения), основные тезисы списком, ключевые термины/формулы (если есть).',
    'Не выдумывай факты, которых нет в тексте.',
  ].join(' '),
  quiz: [
    'Ты — помощник для подготовки к зачётам и экзаменам в колледже КГК.',
    'На основе текста или фото конспекта составь: 1) короткую шпаргалку (до 6 пунктов) и 2) 5–7 вопросов для самопроверки с краткими ответами отдельным блоком внизу.',
    'Пиши на русском языке, чётко и без воды.',
  ].join(' '),
  notice: [
    'Ты помогаешь преподавателю колледжа КГК составить короткое и вежливое объявление для группы студентов.',
    'Верни только готовый текст объявления (без кавычек, вступлений и пояснений), длиной не более 240 символов, на русском языке.',
  ].join(' '),
  chat: [
    'Ты — умный помощник приложения «КГК Расписание» для студентов и преподавателей колледжа.',
    'Помогай с вопросами по расписанию (опирайся только на переданный контекст), решай учебные задачи пошагово и сокращай конспекты.',
    'Отвечай на русском языке, дружелюбно, аккуратно и по существу.',
  ].join(' '),
};

function getClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      503,
      'ИИ-помощник пока не настроен: добавьте ключ GEMINI_API_KEY на сервере.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function estimateBase64Bytes(b64: string): number {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

export function validateAiRequest(raw: Record<string, unknown> | null): AiRequestInput {
  if (!raw) {
    throw new AiServiceError(400, 'Некорректное тело запроса.');
  }

  const modeRaw = typeof raw.mode === 'string' ? raw.mode.trim() : 'chat';
  const mode = (AI_MODES as readonly string[]).includes(modeRaw)
    ? (modeRaw as AiMode)
    : (() => {
        throw new AiServiceError(400, 'Неизвестный режим ИИ-помощника.');
      })();

  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (message.length > MAX_MESSAGE_CHARS) {
    throw new AiServiceError(400, `Текст слишком длинный (максимум ${MAX_MESSAGE_CHARS} символов).`);
  }

  let scheduleContext: string | undefined;
  if (typeof raw.scheduleContext === 'string' && raw.scheduleContext.trim()) {
    scheduleContext = raw.scheduleContext.trim().slice(0, MAX_CONTEXT_CHARS);
  }

  let image: AiImagePayload | undefined;
  const rawImage = raw.image;
  if (rawImage && typeof rawImage === 'object' && !Array.isArray(rawImage)) {
    const imgObj = rawImage as Record<string, unknown>;
    const mimeType = typeof imgObj.mimeType === 'string' ? imgObj.mimeType.trim().toLowerCase() : '';
    const dataRaw = typeof imgObj.data === 'string' ? imgObj.data.trim().replace(/\s+/g, '') : '';
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new AiServiceError(400, 'Поддерживаются только изображения JPEG, PNG и WebP.');
    }
    if (!dataRaw || !BASE64_RE.test(dataRaw)) {
      throw new AiServiceError(400, 'Некорректные данные изображения.');
    }
    if (estimateBase64Bytes(dataRaw) > MAX_IMAGE_BYTES) {
      throw new AiServiceError(400, 'Изображение слишком большое (максимум 1,5 МБ).');
    }
    image = {
      mimeType: mimeType as AiImagePayload['mimeType'],
      data: dataRaw,
    };
  }

  if (!message && !image) {
    throw new AiServiceError(400, 'Введите вопрос, текст конспекта или прикрепите фото.');
  }

  const history: AiHistoryItem[] = [];
  if (Array.isArray(raw.history)) {
    for (const item of raw.history.slice(-MAX_HISTORY_ITEMS)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const role = obj.role === 'user' || obj.role === 'assistant' ? obj.role : null;
      const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, MAX_HISTORY_TEXT_CHARS) : '';
      if (role && text) history.push({ role, text });
    }
  }

  return {
    mode,
    message: message || 'Разбери это изображение.',
    scheduleContext,
    history,
    image,
  };
}

function buildPromptText(input: AiRequestInput): string {
  const parts: string[] = [];

  if (input.scheduleContext && (input.mode === 'schedule' || input.mode === 'chat' || input.mode === 'notice')) {
    parts.push(`Актуальное расписание:\n${input.scheduleContext}`);
  }

  if (input.history && input.history.length > 0 && input.mode !== 'notice') {
    const transcript = input.history
      .map((item) => `${item.role === 'user' ? 'Пользователь' : 'Помощник'}: ${item.text}`)
      .join('\n');
    parts.push(`Предыдущие сообщения диалога:\n${transcript}`);
  }

  parts.push(`Запрос пользователя:\n${input.message}`);
  return parts.join('\n\n');
}

function extractStatusCode(err: unknown): number {
  if (!err || typeof err !== 'object') return 0;
  const rec = err as Record<string, unknown>;
  if (typeof rec.status === 'number') return rec.status;
  if (typeof rec.statusCode === 'number') return rec.statusCode;
  const msg = String(rec.message ?? '');
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) return 429;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|API_KEY_INVALID|invalid api key/i.test(msg)) return 400;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  return 0;
}

async function runInteraction(
  ai: GoogleGenAI,
  model: string,
  input: AiRequestInput,
  promptText: string,
): Promise<string> {
  const content = input.image
    ? [
        { type: 'image' as const, mime_type: input.image.mimeType, data: input.image.data },
        { type: 'text' as const, text: promptText },
      ]
    : promptText;

  const thinkingLevel =
    input.mode === 'solve' ? 'medium' : model === PRIMARY_MODEL ? 'low' : 'minimal';

  const interaction = await ai.interactions.create({
    model,
    input: content,
    system_instruction: SYSTEM_INSTRUCTIONS[input.mode],
    generation_config: { thinking_level: thinkingLevel },
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new AiServiceError(502, 'Нейросеть вернула пустой ответ. Попробуйте переформулировать запрос.');
  }
  return text;
}

export async function generateAiReply(input: AiRequestInput): Promise<AiResult> {
  const ai = getClient();
  const promptText = buildPromptText(input);

  const primaryModel = input.mode === 'summary' && !input.image ? FALLBACK_MODEL : PRIMARY_MODEL;
  const fallbackModel = primaryModel === PRIMARY_MODEL ? FALLBACK_MODEL : PRIMARY_MODEL;

  try {
    const reply = await runInteraction(ai, primaryModel, input, promptText);
    return { reply, model: primaryModel };
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    const status = extractStatusCode(err);

    // Retry once on the alternate free-tier model for rate limits or transient overload
    if (status === 429 || status === 503 || status === 500 || status === 404) {
      try {
        const reply = await runInteraction(ai, fallbackModel, input, promptText);
        return { reply, model: fallbackModel };
      } catch (fallbackErr) {
        if (fallbackErr instanceof AiServiceError) throw fallbackErr;
        const fbStatus = extractStatusCode(fallbackErr);
        if (fbStatus === 429) {
          throw new AiServiceError(
            429,
            'Лимит бесплатных запросов Gemini временно исчерпан. Повторите через минуту.',
          );
        }
        if (fbStatus === 403 || fbStatus === 400) {
          throw new AiServiceError(
            503,
            'Ключ GEMINI_API_KEY отклонён. Проверьте настройки секретов на сервере.',
          );
        }
      }
    }

    if (status === 429) {
      throw new AiServiceError(
        429,
        'Лимит бесплатных запросов Gemini временно исчерпан. Повторите через минуту.',
      );
    }
    if (status === 403 || status === 400) {
      throw new AiServiceError(
        503,
        'Ключ GEMINI_API_KEY отклонён. Проверьте настройки секретов на сервере.',
      );
    }
    throw new AiServiceError(502, 'Не удалось получить ответ от ИИ. Попробуйте позже.');
  }
}
