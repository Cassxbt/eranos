/**
 * Why the ledger is keyed to the ME ID: the same move to a new wallet under an ME ID ledger and under an
 * address ledger. The ME ID column is what the contract's local tests assert; the address column is an
 * explanation of a design Eranos does not use. The recorded testnet run never moved Ada's wallet.
 */
const ROWS: [string, string, string][] = [
  ['Ada’s ME ID moves to a new wallet', 'The ME ID keeps its record: 6 of 10 in use, and any debt or block it later gets', 'The new wallet starts empty: 0 in use, no debt, no block'],
  ['Before her deadline, a new circle asks for 6 more', 'Refused: 6 in use plus 6 is over the cap of 10', 'Would lock: the fresh address has a fresh cap'],
  ['After the deadline passes unpaid, before anyone settles', 'Refused: the ME ID is overdue', 'Would lock'],
  ['After a circle records the miss', 'Refused: the ME ID is blocked from new advances on this contract', 'Would lock'],
  ['The old wallet asks to withdraw Ada’s credit', 'Refused: the ME ID is now controlled by another wallet', 'Paid to whoever holds the old wallet'],
  ['The new wallet withdraws', 'Paid to the new controller, once', 'Nothing to withdraw'],
  ['Ada’s overdue debt', 'Still owed by the same ME ID; any wallet may repay it to the named member', 'Stays with the old wallet; the fresh wallet has no linked history'],
  ['Ada repays every unit she owes', 'Still blocked from new advances on this contract; she can still join a circle with a limit of 0 and save', 'Never blocked'],
]

export function IdentityMove() {
  return (
    <section className="identity" aria-labelledby="identity-title" id="wallet-move">
      <div className="identity-head">
        <p className="kicker">Local contract test · not part of the testnet run</p>
        <h2 id="identity-title">
          A new wallet is
          <br />
          <em>not a new person.</em>
        </h2>
        <p className="intro">Eranos keeps every limit, debt and block against the ME ID, and asks ME Hub which wallet controls it before paying anyone.</p>
      </div>
      <div className="table-scroll" tabIndex={0} aria-label="ME ID ledger compared with an address ledger">
        <table className="compare-table">
          <thead>
            <tr>
              <th scope="col">After the move</th>
              <th scope="col">Eranos, keyed to the ME ID</th>
              <th scope="col">A ledger keyed to wallet addresses (explanation only)</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([when, me, address]) => (
              <tr key={when}>
                <th scope="row">{when}</th>
                <td>{me}</td>
                <td className="dim">{address}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        Asserted by <span className="mono">stale_wallet_cannot_act_after_rebind</span> and <span className="mono">debt_and_capacity_follow_the_me_id_not_the_wallet</span> in{' '}
        <span className="mono">contracts/eranos/tests/identity.rs</span> and, for the order of refusals, <span className="mono">same_lock_request_has_three_distinct_reasons_to_fail</span> in{' '}
        <span className="mono">tests/controls.rs</span>. These rebind an ME ID inside a local test chain. The block outlasts full repayment by design in this pilot; a way back for members who repay is open work. On ME Hub, issuing and rebinding an ME ID is the identity
        module's job; Eranos only reads it. The record is per Eranos deployment: another deployment keeps its own ledger.
      </p>
    </section>
  )
}
