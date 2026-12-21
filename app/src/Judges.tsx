import { DEPLOYMENT, units } from './chain'
import { CONTRACT_TESTS, EVIDENCE_FAULTS } from './claims'
import { Receipt } from './ProofPage'
import { RECORDED } from './proof-load'
import { DECISION, RUN, secondsOf, utc } from './recording'

const RUBRIC: [string, string, string][] = [
  [
    'Technical implementation',
    '30',
    `A Rust CosmWasm contract with ${CONTRACT_TESTS} tests: scenarios, identity cases, 2,000 generated histories, a 15-seat four-circle stress run, 192 contract simulations across three limits for each of two seats, and independent review suites, with custody, ledger and cap invariants checked after every call. The full run is recorded on the public testnet, and the Proof page re-derives it from the node in your browser, with ${EVIDENCE_FAULTS} evidence-fault cases behind its verdict.`,
  ],
  [
    'ME Network integration',
    '25',
    "The contract queries ME Hub's identity module itself. Proposing and approving need an active ME ID at KYC level 2 or above, bound to the signing wallet; anyone may relay the lock, which rechecks every approved member's active ME ID, level and wallet. Before any advance, the recipient and every member funding it must still hold active ME IDs. Only the ME ID's current active wallet can withdraw. Anyone may settle a turn or pay a debt. One ledger keyed by ME ID caps borrowing and remembers a missed repayment across every circle on this deployment.",
  ],
  [
    'Product value',
    '20',
    'Each member chooses how much of their savings earlier members may receive early, and sees before signing what is theirs, what is at risk and what they owe. In the second seat, a limit of 2 lets Ben borrow 4 on his turn with at most 2 of his own at risk. A default costs only the members who agreed to fund that person, by at most what they agreed, under the stated assumptions.',
  ],
  ['Innovation', '15', 'Every advance is a named, consented amount between two people rather than a pooled pot, and the ME ID ledger lets a later circle see an overdue debt before the first circle has even recorded it.'],
  ['User experience', '10', 'A wallet-free opening that rests on the real decision, plain-language receipts, a one-click proof, and a reviewed, frozen request before any signature.'],
]

const REAL: [string, string, string][] = [
  [`The ${RUN.executions}-execution run: formation, ME ID gate, cross-circle cap, withheld advance, savings-only latch, exit, guarded repayment, withdrawals`, 'Recorded testnet', `ME Hub testnet, blocks ${RUN.start.toLocaleString()}–${RUN.end.toLocaleString()}; ${RUN.failed} refused on chain`],
  ['A wallet with no ME ID is refused (identity module code 111)', 'Recorded testnet', 'the first refusal below'],
  ['Re-deriving every payout, approval and balance from the node', 'Live read', 'runs in your browser on the Proof page'],
  ['KYC level below 2, an inactive ME ID, an ME ID moved to a new wallet, an identity outage at draw time', 'Local contract test', "contract tests against a stand-in for ME Hub's identity module"],
  ["Choosing a limit in Ben's or Dara's seat", 'Simulation', "the contract's settlement rules in the browser, matched against 192 Rust runs for each seat"],
  ['Repaying one second after the cutoff, and the same wallet under another ME ID', 'Local contract test', 'tests/controls.rs: paid by the 07:39:28 cutoff, Circle 3 releases 4; one second late, 0, in either settlement order'],
  [
    'Signing with Keplr from the app',
    'Real wallet, testnet',
    'a separate instance of code 216 (me10vz40…6kcpf2): one participant signed propose, approve, deposit 10 and withdraw 10 from the local build, and two test accounts took the other seats; the public site is read-only',
  ],
  [
    'Forming a circle (propose, approve, lock)',
    'Practice and local signing',
    'Form a circle practises on this site and signs nothing; the local build proposes and approves from a wallet; anyone may relay a fully approved lock, and a test account relayed the rehearsal lock',
  ],
  ['ME Pass in-app signing, gas sponsorship', 'Not shipped', 'members pay their own testnet fees'],
]

const TONE: Record<string, string> = { 'Recorded testnet': 'mint', 'Live read': 'mint', 'Real wallet, testnet': 'mint', 'Not shipped': 'coral' }

export function Judges() {
  const key = RECORDED.filter((e) => e.key)
  return (
    <div className="page">
      <section className="page-head rise">
        <p className="kicker">For judges · no wallet</p>
        <h1>
          Six stops.
          <br />
          <em>No wallet.</em>
        </h1>
        <ol className="path">
          <li>
            <a href="#/">The opening</a>: Circle {DECISION.circleB} settled at {utc(secondsOf(DECISION.withheld.time))} UTC and released{' '}
            {units(DECISION.released)} to {DECISION.person}, {DECISION.afterCutoff} seconds after Circle {DECISION.circleA}'s cutoff and {DECISION.beforeRecord} seconds before
            Circle {DECISION.circleA} recorded the miss. Press View receipt.
          </li>
          <li>
            <a href="#/limit">Take Ben's seat</a>: letting Ada use 2 lets him borrow 4 on his turn, and Ada's miss leaves him 8 with 2 still owed. Then{' '}
            <a href="#/limit?seat=dara">take Dara's</a>, who gets nothing early in her place, and compare the recorded 2 with 0.
          </li>
          <li>
            Below: proposal 2 asked for 6 more and was refused at the cap; proposal 3, approved in advance at 4, locked.
          </li>
          <li>
            On the overview, <em>A new wallet is not a new person</em>: the local contract test of an ME ID moving wallets.
          </li>
          <li>
            <em>What Ben got back</em>: five receipts reconcile 10 in, 9 withdrawn and 1 still owed to him.
          </li>
          <li>
            <a href="#/proof">The Proof page</a>: choose Remove one approval, read the named mismatch, restore, and open any receipt.
          </li>
        </ol>
      </section>

      <section className="section">
        <p className="kicker">The decisive transactions</p>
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
          Contract <span className="mono">{DEPLOYMENT.contract}</span>, code {DEPLOYMENT.codeId}, instantiated with no admin; the Proof page checks that, the code bytes and every
          transaction above against the public node.
        </p>
      </section>

      <section className="section">
        <p className="kicker">Against the HARBOR rubric</p>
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
        <p className="kicker">What is real, and how it is known</p>
        <table className="real">
          <tbody>
            {REAL.map(([what, status, note]) => (
              <tr key={what}>
                <td>{what}</td>
                <td>
                  <span className={`tag tag-${TONE[status] ?? 'brass'}`}>{status}</span>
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
