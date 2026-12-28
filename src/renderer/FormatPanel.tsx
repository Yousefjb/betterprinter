import { LINE_LIMITS, PLAIN, SIZE_LIMITS, isPlain, type BlockFormat } from '../core/format'

/** Controls for how the selected blocks look. `web` books can also turn bold or slanted text back to normal. */
export function FormatPanel({ format, web, picture, onChange }: {
  format: BlockFormat; web: boolean; picture: boolean; onChange: (change: Partial<BlockFormat>) => void
}) {
  const round = (value: number): number => Math.round(value * 100) / 100
  const step = (label: string, value: string, less: Partial<BlockFormat> | null, more: Partial<BlockFormat> | null): React.ReactNode => (
    <div className="stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button aria-label={`${label}: less`} disabled={!less} onClick={() => less && onChange(less)}>−</button>
      <output>{value}</output>
      <button aria-label={`${label}: more`} disabled={!more} onClick={() => more && onChange(more)}>+</button>
    </div>
  )
  const choice = (value: boolean | null): string => (value === null ? '' : String(value))
  const pick = (text: string): boolean | null => (text === '' ? null : text === 'true')
  return <>
    {step('Size', `${Math.round(format.size * 100)}%`,
      format.size > SIZE_LIMITS.min ? { size: round(format.size - 0.1) } : null, format.size < (picture && web ? 1 : SIZE_LIMITS.max) ? { size: round(format.size + 0.1) } : null)}
    {!picture && <>
      <label className="field">Weight
        <select value={choice(format.bold)} onChange={(e) => onChange({ bold: pick(e.target.value) })}>
          <option value="">Original</option><option value="true">Bold</option>{web && <option value="false">Not bold</option>}
        </select>
      </label>
      <label className="field">Slant
        <select value={choice(format.italic)} onChange={(e) => onChange({ italic: pick(e.target.value) })}>
          <option value="">Original</option><option value="true">Italic</option>{web && <option value="false">Upright</option>}
        </select>
      </label>
    </>}
    <label className="field">Alignment
      <select value={format.align ?? ''} onChange={(e) => onChange({ align: (e.target.value || null) as BlockFormat['align'] })}>
        <option value="">Original</option><option value="start">Start of the line</option><option value="center">Centre</option><option value="end">End of the line</option>
        {!picture && <option value="justify">Both edges straight</option>}
      </select>
    </label>
    {!picture && step('Line spacing', `${Math.round(format.line * 100)}%`,
      format.line > LINE_LIMITS.min ? { line: round(format.line - 0.1) } : null, format.line < LINE_LIMITS.max ? { line: round(format.line + 0.1) } : null)}
    {step('Space above', format.above > 0 ? `+${format.above}` : String(format.above),
      format.above > -30 ? { above: format.above - 3 } : null, format.above < 90 ? { above: format.above + 3 } : null)}
    {!isPlain(format) && <button className="quiet" onClick={() => onChange(PLAIN)}>Back to the original look</button>}
  </>
}
