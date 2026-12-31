import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from './lib/motion'

/** Rolls a figure to its new value. The exact value is always what it ends on. */
export function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const start = from.current
    const duration = reducedMotion() ? 0 : 600
    let frame = 0
    let began: number | undefined
    const step = (time: number) => {
      began ??= time
      const progress = duration ? Math.min(1, (time - began) / duration) : 1
      from.current = progress === 1 ? value : start + (value - start) * (1 - (1 - progress) ** 3)
      setShown(from.current)
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <>{format(shown)}</>
}
