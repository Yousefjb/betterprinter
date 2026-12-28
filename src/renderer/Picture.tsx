import { useEffect, useRef, useState } from 'react'
import type { RawImage } from '../shared/types'

/**
 * Draws a picture made by the PDF process. It loads only once it is on screen, and again whenever
 * `name` changes. The old picture stays visible until the new one is ready.
 */
export function Picture({ name, ratio, load, label }: { name: string; ratio: number; load: (width: number) => Promise<RawImage>; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)
  const [width, setWidth] = useState(0)
  const [failed, setFailed] = useState('')
  const [drawn, setDrawn] = useState('')
  const latest = useRef(load)
  latest.current = load

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const seen = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { scrollMargin: '300px' } as IntersectionObserverInit)
    const size = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width * devicePixelRatio)))
    seen.observe(element)
    size.observe(element)
    return () => { seen.disconnect(); size.disconnect() }
  }, [])

  useEffect(() => {
    if (!visible || width < 8) return
    let stale = false
    // A short wait skips pages that are only scrolled past.
    const timer = setTimeout(() => {
      latest.current(width).then((image) => {
        const element = canvas.current
        if (stale || !element) return
        element.width = image.width
        element.height = image.height
        element.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
        element.dataset.ready = name
        setDrawn(name)
        setFailed('')
      }, (error: Error) => { if (!stale) setFailed(error.message) })
    }, 60)
    return () => { stale = true; clearTimeout(timer) }
  }, [visible, width, name])

  return (
    <div className={drawn && drawn !== name && visible ? 'picture stale' : 'picture'} style={{ aspectRatio: ratio }}>
      <canvas ref={canvas} role="img" aria-label={label} />
      {failed && <p className="picture-error">{failed}</p>}
    </div>
  )
}
