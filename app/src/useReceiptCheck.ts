import { useEffect, useState } from 'react'
import { forgetReceipts, onRecheck } from './chain'
import { checkReceipt, type Check } from './recording'
import type { RecordedStep } from './verify'

/**
 * The live check of one recorded receipt, on the read every screen shares. It runs again whenever any
 * screen asks for a fresh check, so a temporary outage is never stuck on screen.
 */
export function useReceiptCheck(step: RecordedStep | null): Check {
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<{ step: RecordedStep; round: number; check: Check } | null>(null)
  useEffect(() => onRecheck(() => setRound((r) => r + 1)), [])
  useEffect(() => {
    if (!step) return
    let live = true
    checkReceipt(step).then(
      (check) => live && setResult({ step, round, check }),
      (e) => live && setResult({ step, round, check: { state: 'unavailable', detail: String((e as Error)?.message ?? e) } }),
    )
    return () => {
      live = false
    }
  }, [step, round])
  return result && result.step === step && result.round === round ? result.check : { state: 'checking' }
}

/** Starts a fresh check of every receipt on every screen. */
export const checkAgain = () => forgetReceipts()
