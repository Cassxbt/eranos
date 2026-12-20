/** Reads everything the verifier needs from a public ME Hub node, retrying if the contract moved mid-read. */
import { DEPLOYMENT, NETWORK, allProposals, balance, codeChecksum, contractHistory, latestBlock, smart, txByHash, type TxResponse } from './chain'
import type { AccountView, CircleView, Config, CustodyView } from './types'
import type { ContractInfo, Inputs, Read, RecordedStep } from './verify'
import deployment from './deployment.json'
import evidence from './evidence.json'

export const PINNED = {
  chainId: NETWORK.chainId,
  contract: DEPLOYMENT.contract,
  codeId: DEPLOYMENT.codeId,
  checksum: DEPLOYMENT.checksum,
  config: deployment.instantiate_msg as Config,
}

export const RECORDED = evidence as unknown as RecordedStep[]

async function read<T>(p: Promise<T>): Promise<Read<T>> {
  try {
    return { ok: true, value: await p }
  } catch (e) {
    return { ok: false, error: (e as Error).message.slice(0, 160) }
  }
}

async function contractInfo(): Promise<ContractInfo> {
  const r = await fetch(`${NETWORK.lcd}/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}`)
  if (!r.ok) throw new Error(`${r.status}`)
  const info = (await r.json()).contract_info
  if (!info || typeof info.code_id !== 'string' || typeof info.admin !== 'string') throw new Error('malformed contract metadata')
  return { code_id: info.code_id, admin: info.admin }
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

async function liveState() {
  const proposals = await read(allProposals())
  const locked = proposals.ok ? proposals.value.filter((p) => p.proposal.locked) : []
  const dids = proposals.ok ? [...new Set(proposals.value.flatMap((p) => p.proposal.members.map((m) => m.did)))] : []
  const [circles, accounts, custody, bank] = await Promise.all([
    read(Promise.all(locked.map((p) => smart<CircleView>({ circle: { id: p.proposal.id } })))),
    read(bounded(dids.map((did) => () => smart<AccountView>({ account: { did } })))),
    read(smart<CustodyView>({ custody: {} })),
    read(balance(DEPLOYMENT.contract).then(String)),
  ])
  return { proposals, circles, accounts, custody, bank }
}

export async function loadInputs(receipts?: Record<string, Read<TxResponse>>): Promise<Inputs> {
  const [info, checksum, config, recorded] = await Promise.all([
    read(contractInfo()),
    read(codeChecksum(DEPLOYMENT.codeId)),
    read(smart<Config>({ config: {} })),
    receipts ? Promise.resolve(receipts) : receiptsFor(RECORDED),
  ])
  for (let attempt = 0; ; attempt++) {
    const from = await read(latestBlock())
    const state = await liveState()
    const history = await read(contractHistory())
    const to = await read(latestBlock())
    const moved = from.ok && history.ok && history.value.txs.some((t) => Number(t.height) > from.value.height)
    if (moved && attempt < 2) continue
    return {
      pinned: PINNED,
      contractInfo: info,
      codeChecksum: checksum,
      config,
      history,
      ...state,
      recorded: RECORDED,
      receipts: recorded,
      window: from.ok && to.ok && !moved ? { from: from.value.height, to: to.value.height } : undefined,
    }
  }
}
