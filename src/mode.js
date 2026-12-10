// Режим игры: «Симулятор» (износ, топливо, поломки, сход) или «Аркада» (болид не ломается, шины и топливо вечные).
// Одно общее значение на заезд: ставит main.js при старте (startSession), читают физика ботов, правила гонки и табло.
// Онлайн (сервер) этот файл не трогает — там всегда симулятор.
let arcade = false

export const isArcade = () => arcade
export function setArcade(on) {
  arcade = !!on
  if (typeof document !== 'undefined') document.body?.classList.toggle('arcade', arcade)
}

// табло износа и повреждений в аркаде не нужно (стиль вставляем сами, общую разметку не трогаем)
if (typeof document !== 'undefined') {
  const st = document.createElement('style')
  st.textContent = 'body.arcade #carStatus, body.arcade #pitPlan { display: none !important; }'
  document.head.appendChild(st)
}
