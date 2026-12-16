/** Approved teacher names. Individual access codes are kept only in Vercel environment variables. */
export const TEACHER_ACCOUNTS = [
  'Барсукова М.П.',
  'Ефимов В.Н.',
  'Иванова К.А.',
  'Идрисова Л.Л.',
  'Исхакова Г.Г.',
  'Каннуников С.В.',
  'Корчагина Е.И.',
  'Макеева Е.А.',
  'Максимова Т.',
  'Максимова Т.Н.',
  'Сагдатова О.А.',
  'Сидоренко Е.В.',
  'Симонова М.И.',
  'Скучилова Т.В.',
  'Титова В.А.',
  'Хакимова О.Ф.',
  'Юсупова А.Н.',
  'Яковлева И.В.',
  'Якшибаева А.И.',
  'Якшибаева И.И.',
  'Яппаров Ф.К.',
] as const;

export type ApprovedTeacherName = (typeof TEACHER_ACCOUNTS)[number];
