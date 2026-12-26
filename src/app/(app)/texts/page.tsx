import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { nowEastern } from "@/lib/kanban/time";
import { hiddenList, groupsView, mayUseTexts, textsView, threadView, type Row, type ThreadView } from "@/lib/texts/view";
import { whenLabel } from "@/lib/when";
import AddPerson from "@/components/texts/AddPerson";
import PunchForm from "@/components/texts/PunchForm";
import { punchForm } from "@/lib/jobs/punch";
import SendBox from "@/components/texts/SendBox";
import TextsButton from "@/components/texts/TextsButton";

export const dynamic = "force-dynamic";

// Texts (CC14 spec section 1): Josh's work threads, who is waiting on whom, and one thread with its
// messages. Christine has no menu entry and the address is refused: his texts are his.
export default async function TextsPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!mayUseTexts(user.role)) notFound();
  if (!featureOn("texts")) redirect("/home");
  const one = (k: string) => (typeof searchParams[k] === "string" ? (searchParams[k] as string) : "");
  if (one("t")) {
    const view = await threadView(one("t"));
    return view ? <OneThread v={view} punch={one("punch")} /> : <Gone />;
  }
  if (one("show") === "groups") return <Groups />;
  const q = one("q");
  const v = await textsView(q);
  return (
    <>
      <div className="card">
        <h1>Texts</h1>
        <p className="subtle" data-testid="texts-counts">
          {v.waitingYou.length} waiting on you · {v.waitingThem.length} waiting on them · {v.unreadThreads} unread
        </p>
        <form method="get" className="secret-row" role="search">
          <input type="search" name="q" defaultValue={q} aria-label="Search texts" placeholder="Search names, numbers, jobs and messages" data-testid="texts-search" />
          <button className="btn ghost" type="submit">Search</button>
          <Link className="btn ghost" href="/texts?show=groups" data-testid="texts-groups">Group chats</Link>
        </form>
        {v.problem ? <p className="error" role="alert">{v.problem}</p> : null}
      </div>
      {q ? null : (
        <div className="card">
          <h2>Waiting</h2>
          <Section testid="waiting-you" title="Waiting on you" rows={v.waitingYou} empty="Nobody is waiting on you." dismiss />
          <Section testid="waiting-them" title="Waiting on them" rows={v.waitingThem} empty="You are not waiting on anybody." dismiss />
          <details data-testid="handled">
            <summary>Handled in the last 7 days ({v.handled.length})</summary>
            {v.handled.map((r) => <ThreadRow key={r.key} r={r} note={r.reason} />)}
          </details>
        </div>
      )}
      {v.unknown.length > 0 ? (
        <div className="card" data-testid="texts-unknown">
          <h2>Unknown numbers</h2>
          <p className="subtle">Say what each one is. Personal and Spam take it off this screen. Open one to read it first.</p>
          {v.unknown.map((r) => (
            <ThreadRow key={r.key} r={r}><MarkButtons k={r.key} /></ThreadRow>
          ))}
        </div>
      ) : null}
      <div className="card" data-testid="texts-all">
        <h2>{q ? "Found" : "All work threads"}</h2>
        {v.rows.length === 0 ? <p className="subtle">{q ? "Nothing matches." : "No work threads yet."}</p> : null}
        {v.rows.map((r) => <ThreadRow key={r.key} r={r} />)}
      </div>
      {q ? null : <Hidden />}
    </>
  );
}

const open = (key: string) => `/texts?t=${encodeURIComponent(key)}`;

function Section({ title, rows, empty, testid, dismiss }: { title: string; rows: Row[]; empty: string; testid: string; dismiss?: boolean }) {
  return (
    <div data-testid={testid}>
      <h3>{title} · {rows.length}</h3>
      {rows.length === 0 ? <p className="subtle">{empty}</p> : null}
      {rows.map((r) => (
        <ThreadRow key={r.key} r={r} note={`Since ${whenLabel(r.waitSince)}`}>
          {dismiss ? <TextsButton k={r.key} what="no-reply">No reply needed</TextsButton> : null}
        </ThreadRow>
      ))}
    </div>
  );
}

function ThreadRow({ r, note, children }: { r: Row; note?: string; children?: React.ReactNode }) {
  return (
    <div className="needs-row" data-testid={`thread-${r.key}`}>
      <Link className="needs-main text-link" href={open(r.key)}>
        <span className="title">
          {r.name}
          {r.unread ? <span className="needs-pin" data-testid="unread">{r.unread} unread</span> : null}
        </span>
        {r.preview ? <span className="text-preview">{r.preview}</span> : null}
        <span className="subtle">
          {[r.number !== r.name ? r.number : "", r.role, r.job, whenLabel(r.lastAt), note].filter(Boolean).join(" · ")}
        </span>
      </Link>
      {children ? <div className="needs-actions">{children}</div> : null}
    </div>
  );
}

function MarkButtons({ k }: { k: string }) {
  return (
    <>
      <TextsButton k={k} what="work">Work</TextsButton>
      <TextsButton k={k} what="personal">Personal</TextsButton>
      <TextsButton k={k} what="spam">Spam</TextsButton>
    </>
  );
}

function Hidden() {
  const list = hiddenList();
  if (list.length === 0) return null;
  return (
    <div className="card">
      <details data-testid="texts-hidden">
        <summary>Numbers you marked personal or spam ({list.length})</summary>
        {list.map((h) => (
          <div key={h.key} className="needs-row">
            <div className="needs-main">{h.number} <span className="subtle">· {h.mark}</span></div>
            <TextsButton k={h.key} what="unmark">Undo</TextsButton>
          </div>
        ))}
      </details>
    </div>
  );
}

async function Groups() {
  const { groups, problem } = await groupsView();
  return (
    <div className="card">
      <h1>Group chats</h1>
      <p className="subtle">A group is read only while you include it. <Link href="/texts">Back to Texts</Link></p>
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      {groups.map((x) => (
        <div key={x.key} className="needs-row" data-testid={`group-${x.key}`}>
          <div className="needs-main">
            <span className="title">{x.name}</span>
            <div className="subtle">{x.members} · {whenLabel(nowEastern(new Date(x.lastAt)))}</div>
          </div>
          {x.byName ? <span className="subtle">Included by name in Settings</span> : x.picked ? <TextsButton k={x.key} what="unmark">Stop including</TextsButton> : <TextsButton k={x.key} what="group">Include</TextsButton>}
        </div>
      ))}
    </div>
  );
}

function Gone() {
  return (
    <div className="card" data-testid="thread-gone">
      <h1>Not on this screen</h1>
      <p>This thread is personal, left out, or no longer in Messages. <Link href="/texts">Back to Texts</Link></p>
    </div>
  );
}

function OneThread({ v, punch }: { v: ThreadView; punch: string }) {
  const { row, who } = v;
  const canPunch = featureOn("punch_items");
  const from = canPunch && punch ? v.bubbles.find((b) => !b.mine && String(b.row) === punch) : undefined;
  return (
    <>
      <div className="card">
        <p className="subtle"><Link href="/texts">Back to Texts</Link></p>
        <h1 data-testid="thread-name">{row.name}</h1>
        <p className="subtle" data-testid="thread-who">{[row.number !== row.name ? row.number : "", row.role, row.job].filter(Boolean).join(" · ")}</p>
        <div className="needs-actions">
          {row.wait !== "none" ? (
            <>
              <strong data-testid="thread-wait">{row.wait === "you" ? "Waiting on you" : "Waiting on them"} since {whenLabel(row.waitSince)}</strong>
              <TextsButton k={row.key} what="no-reply">No reply needed</TextsButton>
            </>
          ) : row.kind !== "unknown" ? <span className="subtle" data-testid="thread-wait">{row.reason}</span> : null}
          {who && (row.kind === "unknown" || v.mark === "work") ? <MarkButtons k={row.key} /> : null}
          {who && row.kind === "work" && v.mark !== "work" ? <TextsButton k={row.key} what="personal">This is personal</TextsButton> : null}
        </div>
      </div>
      {v.canAdd ? (
        <div className="card" id="add">
          <h2>Not in EZ Binder</h2>
          <AddPerson k={row.key} />
        </div>
      ) : null}
      {from ? (
        <div className="card" id="punch">
          <h2>Add punch item</h2>
          <p className="subtle">From their message{from.text ? <>: &ldquo;{from.text.slice(0, 300)}&rdquo;</> : <>. A photo cannot be sent to EZ Binder from here, so say what it shows.</>}</p>
          <PunchForm form={punchForm(from.text, (who?.jobs ?? []).map((j) => j.name))} formId={randomUUID()} />
          <Link href={open(row.key)}>Close</Link>
        </div>
      ) : null}
      <div className="card">
        {v.problem ? <p className="error" role="alert">{v.problem}</p> : null}
        <ol className="bubbles" data-testid="bubbles">
          {v.bubbles.map((b) => (
            <li key={b.row} className={b.mine ? "bubble mine" : "bubble"}>
              {b.from && !b.mine ? <span className="subtle">{b.from}</span> : null}
              {b.text ? <span className="said">{b.text}</span> : null}
              {b.files.map((f, i) => <span key={i} className="subtle">Attachment: {[f.name, f.type].filter(Boolean).join(", ") || "file"}</span>)}
              <span className="subtle">{[whenLabel(nowEastern(new Date(b.at))), b.note, ...b.reactions].filter(Boolean).join(" · ")}</span>
              {canPunch && !b.mine && (b.text || b.files.length) ? <Link className="subtle" href={`${open(row.key)}&punch=${b.row}#punch`} data-testid="punch-open">Add punch item</Link> : null}
            </li>
          ))}
        </ol>
        {v.canSend ? (
          <SendBox k={row.key} formId={randomUUID()} addresses={v.addresses} last={v.last ? { id: v.last.id, state: v.last.state, reason: v.last.reason, words: v.last.words } : null} />
        ) : (
          <p className="subtle">To reply from here, turn on Send approved replies in Settings, Texts and calls.</p>
        )}
      </div>
    </>
  );
}
