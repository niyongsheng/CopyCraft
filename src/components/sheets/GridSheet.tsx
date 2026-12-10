import { fontStack } from '../../lib/fonts';
import { verticalPunctClass } from '../../lib/grid';
import type { GridModel } from '../../lib/model';
import type { SheetSettings } from '../../types';
import { GridPages } from './GridPages';

export function GridSheet({
  model,
  settings,
  title,
  name,
}: {
  model: GridModel;
  settings: SheetSettings;
  title: string;
  name?: string;
}) {
  const font = fontStack(settings.fontId);

  return (
    <GridPages
      model={model}
      settings={settings}
      title={title}
      name={name}
      pinyinOf={(cell) => cell.pinyin}
      renderCell={(cell) => {
        if (model.vertical) {
          // 竖排时多字词语要纵向堆叠，而不是在格内横排。
          if (cell.role === 'word' && Array.from(cell.text).length > 1) {
            return (
              <span className="v-word">
                {Array.from(cell.text).map((char, charIndex) => (
                  <span key={charIndex}>{char}</span>
                ))}
              </span>
            );
          }
          const punctClass = verticalPunctClass(cell.text);
          if (punctClass) return <span className={punctClass}>{cell.text}</span>;
        }
        return cell.text;
      }}
      charStyle={(cell) => {
        const word = cell.role === 'word';
        const length = Math.max(1, Array.from(cell.text).length);
        return {
          fontSize: word
            ? model.charPx * Math.min(0.66, 1.28 / length)
            : model.charPx,
          lineHeight: 1,
          fontFamily: font,
          fontWeight: settings.fontWeight,
          color: word || !cell.model ? settings.traceColor : settings.inkColor,
          transform: `translate(${settings.offsetX}px, ${settings.offset}px)`,
        };
      }}
    />
  );
}
