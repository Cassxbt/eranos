import { DEPLOYMENT } from './chain'
import { Receipt } from './ProofPage'
import { RECORDED } from './proof-load'

const RUBRIC: [string, string, string][] = [
  ['Technical implementation', '30', 'Rust CosmWasm contract with 53 tests: scenarios A–G, identity cases, 2,000 random histories, a 15-seat four-circle stress run, 192 repayment patterns and two independent adversarial suites. Custody, ledger and cap invariants are checked after every call, accepted or rejected. The full story runs on the public testnet, and this site re-verifies it from chain.'],
  ['ME Network integration', '25', 'The contract queries ME Hub\'s identity module from inside the contract. To propose, approve or lock: an active ME ID at KYC level 2 or above, bound to the signing wallet. Before any advance: the recipient and every member funding it still hold active ME IDs bound to their wallets. To withdraw: only the ME ID\'s current active wallet. Anyone may settle or repay. One ledger keyed by ME ID caps borrowing and remembers a missed repayment across every circle on this deployment. Settlement is in MEC.'],
  ['Product value', '20', 'Each member sees, before signing, what is theirs, what is at risk and what they owe. A default costs only the members who agreed to fund that person, by the amount they agreed.'],
  ['Innovation', '15', 'Every advance is a named, consented amount between two people, rather than a pooled pot. The cross-circle ME ID ledger makes a default follow the person, not the wallet.'],
  ['User experience', '10', 'Plain-language previews computed from the exact message and live contract state. A wallet-free proof page. Keplr signing on ME Hub\'s Ethermint keys, with the app never touching key material.'],
]

const REAL: [string, string, string][] = [
  ['Contract, ME ID gate, cross-circle cap, default latch, exit, guarded repayment, withdrawals', 'Live', 'public testnet, recorded below'],
  ['A wallet with no ME ID is refused', 'Live', 'public testnet, recorded below'],
  ['Wallet-free replay of every payout from chain history', 'Live', 'runs in your browser on /proof'],
  ['ME ID moved to a new wallet; KYC level below 2; ME ID outage at draw time', 'Tested', 'contract tests against a mock of ME Hub\'s identity module'],
  ['Choosing your limit (Dara\'s seat)', 'Simulation', 'computed in the browser with the contract\'s rules and cross-checked against 192 Rust runs'],
  ['Keplr signing from the app', 'Built', 'an end-to-end run with a fresh Keplr wallet is pending'],
  ['ME Pass in-app signing', 'Not shipped', 'needs ME Open Platform mini-app onboarding'],
  ['Gas sponsorship (feegrant)', 'Not shipped', 'members pay their own testnet fees'],
]

export function Judges() {
  const key = RECORDED.filter((e) => e.key)
  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">For judges · 90 seconds</p>
        <h1>
          Three clicks. <em>No wallet.</em>
        </h1>
        <ol className="path">
          <li>
            <a href="#/">On the overview</a>, take Dara's seat and change her limit from 2 to 0. Then press <em>Watch the refusal</em>: a second circle
            withholds Ada's advance seconds before the first circle records her miss.
          </li>
          <li>
            <a href="#/proof">Open the proof page.</a> One verdict covers the deployed code, every approval, every recorded receipt and every payment.
            Remove an approval or add one umec and it must turn red.
          </li>
          <li>
            <a href="#/app">Open the app</a> as Ada, Ben or Eli to see each position exactly as that member would, with the exact message each would sign.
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
              <Receipt hash={e.txhash} />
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
