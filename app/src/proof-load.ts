/** Reads everything the verifier needs from a public ME Hub node, inside one consistent read window when it can get one. */
import { DEPLOYMENT, NETWORK, allProposals, balance, blockTxHashes, codeInfo, contractEvents, contractHistory, contractInfo, historyTotal, latestBlock, smart, txByHash, type TxResponse } from './chain'
import type { AccountView, CircleView, Config, CustodyView } from './types'
import type { Inputs, Pinned, Read, RecordedStep } from './verify'
import deployment from './deployment.json'
import evidence from './evidence.json'

export const RECORDED = evidence as unknown as RecordedStep[]

export const PINNED: Pinned = {
  chainId: NETWORK.chainId,
  contract: DEPLOYMENT.contract,
  codeId: DEPLOYMENT.codeId,
  checksum: DEPLOYMENT.checksum,
  creator: deployment.creator,
  instantiateTx: deployment.instantiate_tx,
  instantiateHeight: deployment.instantiate_height,
  config: deployment.instantiate_msg as Config,
  end: Math.max(...RECORDED.map((s) => s.height)),
}

/** How many times the current-state read is retried when the contract moves during it. */
const WINDOW_ATTEMPTS = 3

async function read<T>(p: Promise<T>): Promise<Read<T>> {
  try {
    return { ok: true, value: await p }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 160) }
  }
}

/** Runs `tasks` with at most `limit` in flight. */
async function bounded<T>(tasks: (() => Promise<T>)[], limit = 6): Promise<T[]> {
  const out: T[] = new Array(tasks.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++
        out[i] = await tasks[i]()
      }
    }),
  )
  return out
}

export async function receiptsFor(steps: RecordedStep[]): Promise<Record<string, Read<TxResponse>>> {
  const reads = await bounded(steps.map((s) => () => read(txByHash(s.txhash))))
  return Object.fromEntries(steps.map((s, i) => [s.txhash, reads[i]]))
}

async function liveState(known: number) {
  const proposals = await read(allProposals(known))
  const views = proposals.ok ? proposals.value.views : []
  const locked = views.filter((p) => p.proposal.locked)
  const dids = [...new Set(views.flatMap((p) => p.proposal.members.map((m) => m.did)))]
  const [circles, accounts, custody, bank] = await Promise.all([
    read(bounded(locked.map((p) => () => smart<CircleView>({ circle: { id: p.proposal.id } })))),
    read(bounded(dids.map((did) => () => smart<AccountView>({ account: { did } })))),
    read(smart<CustodyView>({ custody: {} })),
    read(balance(DEPLOYMENT.contract).then(String)),
  ])
  return { proposals, circles, accounts, custody, bank }
}

/** For each block holding more than one of these transactions, every transaction hash in that block, in order. */
async function blockOrders(txs: TxResponse[]): Promise<Record<number, Read<string[]>>> {
  const hashes = new Map<number, Set<string>>()
  for (const t of txs) hashes.set(Number(t.height), (hashes.get(Number(t.height)) ?? new Set()).add(t.txhash))
  const shared = [...hashes].filter(([, set]) => set.size > 1).map(([h]) => h)
  const reads = await bounded(shared.map((h) => () => read(blockTxHashes(h))))
  return Object.fromEntries(shared.map((h, i) => [h, reads[i]]))
}

export async function loadInputs(): Promise<Inputs> {
  const [info, code, config, receipts] = await Promise.all([read(contractInfo()), read(codeInfo(DEPLOYMENT.codeId)), read(smart<Config>({ config: {} })), receiptsFor(RECORDED)])
  for (let attempt = 1; ; attempt++) {
    const head = await read(latestBlock())
    const history = await read(contractHistory())
    const known = history.ok ? Math.max(0, ...history.value.txs.flatMap((t) => contractEvents(t, DEPLOYMENT.contract)).filter((a) => a.action === 'propose').map((a) => Number(a.proposal))) : 0
    const state = await liveState(known)
    const total = await read(historyTotal())
    const after = await read(latestBlock())
    const newest = history.ok ? Math.max(0, ...history.value.txs.map((t) => Number(t.height))) : 0
    // The window holds only if both headers were read on one network, in order, no Eranos transaction landed
    // after the first header, and none was indexed while the state was being read.
    const consistent =
      head.ok &&
      after.ok &&
      history.ok &&
      total.ok &&
      head.value.chainId === after.value.chainId &&
      after.value.height >= head.value.height &&
      Date.parse(after.value.time) >= Date.parse(head.value.time) &&
      newest <= head.value.height &&
      total.value === history.value.total
    if (!consistent && head.ok && attempt < WINDOW_ATTEMPTS) continue
    return {
      pinned: PINNED,
      head,
      contractInfo: info,
      code,
      config,
      history,
      ...state,
      recorded: RECORDED,
      receipts,
      blockOrder: history.ok ? await blockOrders(history.value.txs) : {},
      window: consistent ? { from: head.value.height, to: after.value.height } : undefined,
    }
  }
}
