import type { CSSProperties, ReactNode } from 'react';
import { frameColorFor, gridTile, rowGridStyle } from '../../lib/grid';
import type { SheetSettings } from '../../types';
import { NameBadge } from '../NameBadge';
import { PageFrame } from '../PageFrame';

interface GridPageModel<TCell> {
  cellW: number;
  rowH: number;
  pinyinH: number;
  /** 竖排时格子右侧拼音条的宽度；0 表示不显示拼音。 */
  pinyinW?: number;
  vertical?: boolean;
  pages: { rows: { cells: TCell[] }[] }[];
}

/** Shared A4 page/row/cell chrome for grid-based sheets. */
export function GridPages<TCell>({
  model,
  settings,
  title,
  name,
  pinyinOf,
  renderCell,
  charStyle,
  charLabel,
}: {
  model: GridPageModel<TCell>;
  settings: SheetSettings;
  title: string;
  name?: string;
  pinyinOf: (cell: TCell) => ReactNode;
  renderCell: (cell: TCell) => ReactNode;
  charStyle?: (cell: TCell) => CSSProperties;
  charLabel?: (cell: TCell) => string | undefined;
}) {
  const tile = {
    borderColor: settings.borderColor,
    lineColor: settings.lineColor,
    showBorder: settings.showBorder,
    pinyinRatio: model.pinyinH / model.rowH,
  };
  const frameColor = frameColorFor(settings);
  const pinyinSize = Math.max(8, Math.round(model.cellW * 0.26));

  return (
    <>
      {model.pages.map((page, pageIndex) => (
        <PageFrame
          key={pageIndex}
          settings={settings}
          title={title}
          aside={name && pageIndex === 0 ? <NameBadge name={name} settings={settings} /> : undefined}
        >
          <div className="grid-frame">
            {model.vertical ? (
              <div className="grid-columns">
                {page.rows.map((column, columnIndex) => (
                  <div
                    className="grid-column-pair"
                    key={columnIndex}
                    style={{ width: model.cellW + (model.pinyinW ?? 0) }}
                  >
                    <div
                      className="grid-column"
                      data-grid-tile=""
                      style={{
                        width: model.cellW,
                        height: model.rowH * column.cells.length,
                        backgroundImage: gridTile(settings.gridStyle, tile),
                        backgroundSize: `${model.cellW}px ${model.rowH}px`,
                        backgroundRepeat: 'repeat-y',
                      }}
                    >
                      {column.cells.map((cell, cellIndex) => (
                        <div
                          className="grid-cell"
                          key={cellIndex}
                          style={{ width: model.cellW, height: model.rowH }}
                        >
                          <div
                            className="grid-char"
                            style={{ height: model.rowH, ...charStyle?.(cell) }}
                            aria-label={charLabel?.(cell)}
                          >
                            {renderCell(cell)}
                          </div>
                        </div>
                      ))}
                    </div>
                    {(model.pinyinW ?? 0) > 0 && (
                      <div className="grid-pinyin-side" style={{ width: model.pinyinW }}>
                        {column.cells.map((cell, cellIndex) => (
                          <div
                            className="grid-vpinyin"
                            key={cellIndex}
                            style={{ width: model.pinyinW, height: model.rowH }}
                          >
                            <span
                              className="grid-vpinyin-text"
                              style={{
                                width: model.rowH,
                                height: model.pinyinW,
                                fontSize: pinyinSize,
                                color: settings.inkColor,
                              }}
                            >
                              {pinyinOf(cell)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              page.rows.map((row, rowIndex) => (
                <div
                  className="grid-row"
                  data-grid-tile=""
                  key={rowIndex}
                  style={{
                    height: model.rowH,
                    marginBottom: settings.lineSpacing,
                    ...rowGridStyle(settings.gridStyle, tile, model.cellW, model.rowH),
                  }}
                >
                  {row.cells.map((cell, cellIndex) => (
                    <div className="grid-cell" key={cellIndex} style={{ width: model.cellW }}>
                      {model.pinyinH > 0 && (
                        <div
                          className="grid-pinyin"
                          style={{
                            height: model.pinyinH,
                            fontSize: pinyinSize,
                            color: settings.inkColor,
                          }}
                        >
                          {pinyinOf(cell)}
                        </div>
                      )}
                      <div
                        className="grid-char"
                        style={{ height: model.cellW, ...charStyle?.(cell) }}
                        aria-label={charLabel?.(cell)}
                      >
                        {renderCell(cell)}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
            {frameColor && (
              <div
                className="grid-frame-edge"
                style={{ borderColor: frameColor }}
                aria-hidden="true"
              />
            )}
          </div>
        </PageFrame>
      ))}
    </>
  );
}
