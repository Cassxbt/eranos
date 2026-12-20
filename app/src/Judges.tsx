import { DEPLOYMENT, explorerTx, shortHash } from './chain'
import evidence from './evidence.json'

const RUBRIC: [string, string, string][] = [
  ['Technical implementation', '30', 'Rust CosmWasm contract with 41 tests: the brief\'s scenarios A–G, identity cases, 2,000 random histories and an adversarial suite. The invariants are checked after every call, accepted or rejected. The full story runs on the public testnet.'],
  ['ME Network integration', '25', 'The contract queries ME Hub\'s identity module in-contract on every lock, draw and withdrawal: active status, KYC level, and the ID\'s current wallet equal to the signer. One ledger keyed by ME ID caps borrowing across every circle. Settlement is in MEC.'],
  ['Product value', '20', 'Each member sees, before signing, what is theirs, what is at risk and what they owe. A default costs only the members who agreed to fund that person, by the amount they agreed.'],
  ['Innovation', '15', 'Every advance is a named, consented amount between two people, rather than a pooled pot. The cross-circle ME ID ledger makes a default follow the person, not the wallet.'],
  ['User experience', '10', 'Plain-language previews computed from the exact message and live contract state. A wallet-free proof page. Keplr signing on ME Hub\'s Ethermint keys, with the app never touching key material.'],
]

const REAL: [string, string, string][] = [
  ['Contract, ME ID gate, cross-circle cap, default latch, exit, guarded repayment, withdrawals', 'Live', 'public testnet, recorded below'],
  ['Wallet-free replay of every payout from chain history', 'Live', 'runs in your browser on /proof'],
  ['ME ID moved to a new wallet; ME ID outage at draw time', 'Tested', 'contract tests against a mock of ME Hub\'s identity module'],
  ['Keplr signing from the app', 'Built', 'an end-to-end run with a fresh Keplr wallet is pending'],
  ['ME Pass in-app signing', 'Not shipped', 'needs ME Open Platform mini-app onboarding'],
  ['Gas sponsorship (feegrant)', 'Not shipped', 'members pay their own testnet fees'],
]

export function Judges() {
  const key = (evidence as { label: string; txhash: string; expect: string; key?: boolean }[]).filter((e) => e.key)
  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">For judges · 90 seconds</p>
        <h1>
          Three clicks. <em>No wallet.</em>
        </h1>
        <ol className="path">
          <li>
            <a href="#/">Watch the story replay</a> on the overview. Every step links to its transaction.
          </li>
          <li>
            <a href="#/proof">Open the proof page.</a> It recomputes every payout from chain and must turn red if you tamper with the evidence.
          </li>
          <li>
            <a href="#/app">Open the app</a> as Ada, Ben or Eli to see each position exactly as that member would.
          </li>
        </ol>
      </section>

      <section className="section">
        <p className="eyebrow">The decisive transactions</p>
        <ul className="txlist">
          {key.map((e) => (
            <li key={e.txhash} className={e.expect === 'refused' ? 'tx-refused' : ''}>
              <span className={`verdict verdict-${e.expect === 'refused' ? 'refused' : 'included'}`}>{e.expect === 'refused' ? 'Refused' : 'Included'}</span>
              <span className="txlist-label">{e.label}</span>
              <a className="mono dim" href={explorerTx(e.txhash)} target="_blank" rel="noreferrer">
                {shortHash(e.txhash)}
              </a>
            </li>
          ))}
        </ul>
        <p className="dim small">
          Contract <span className="mono">{DEPLOYMENT.contract}</span>, code {DEPLOYMENT.codeId}, instantiated with no admin.
        </p>
      </section>

      <section className="section">
        <p className="eyebrow">Against the HARBOR rubric</p>
        <table className="rubric">
          <tbody>
            {RUBRIC.map(([name, pts, evidenceText]) => (
              <tr key={name}>
                <th scope="row">
                  {name}
                  <span className="mono dim"> {pts}</span>
                </th>
                <td>{evidenceText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section">
        <p className="eyebrow">What is real</p>
        <table className="real">
          <tbody>
            {REAL.map(([what, status, note]) => (
              <tr key={what}>
                <td>{what}</td>
                <td>
                  <span className={`tag tag-${status === 'Live' ? 'mint' : status === 'Not shipped' ? 'coral' : 'brass'}`}>{status}</span>
                </td>
                <td className="dim">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
