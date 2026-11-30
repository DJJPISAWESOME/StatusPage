import test from 'node:test';
import assert from 'node:assert/strict';
import { parseClosings, closingKind, closings } from '../src/closings.js';

// The page's real layout (November 2026), with entries added for the tests.
const PAGE = `<HTML><BODY><P><TABLE BORDER=0 CELLPADDING=2 CELLSPACING=1>
<TR><TD COLSPAN=2 CLASS="timestamp" ALIGN=RIGHT>UPDATED MONDAY, NOV 30 AT  6:09 PM</TD></TR><TR><TD>&nbsp;</TD></TR>
<TR><TD CLASS="orgname" BGCOLOR="#D5E4FB" COLSPAN=2><B><A NAME="8">GOVERNMENT</A></B></TD></TR>
<TR><TD BGCOLOR="#EEEEEE"><FONT CLASS="status">Westerly</FONT></TD><TD BGCOLOR="#EEEEEE"><FONT CLASS="orgname">Westerly Senior Citizens Center</FONT>: <FONT CLASS="status">No bingo Wednesday </FONT></TD></TR>
<TR><TD CLASS="orgname" BGCOLOR="#D5E4FB" COLSPAN=2><B><A NAME="1">SCHOOLS - PUBLIC</A></B></TD></TR>
<TR><TD><FONT CLASS="status">Bristol</FONT></TD><TD><FONT CLASS="orgname">Bristol Warren Regional Schools</FONT>: <FONT CLASS="status">2 Hour Delay</FONT></TD></TR>
<TR><TD><FONT CLASS="status">Cranston</FONT></TD><TD><FONT CLASS="orgname">Cranston Public Schools</FONT>: <FONT CLASS="status">Closed</FONT></TD></TR>
</TABLE></BODY></HTML>`;

test('closings are read from the broadcasters table, with the East Bay marked as home', () => {
  const { updated, entries } = parseClosings(PAGE);
  assert.equal(updated, 'MONDAY, NOV 30 AT 6:09 PM');
  assert.deepEqual(
    entries.map(e => [e.section, e.town, e.name, e.status, e.kind, e.home]),
    [
      ['GOVERNMENT', 'Westerly', 'Westerly Senior Citizens Center', 'No bingo Wednesday', 'notice', false],
      ['SCHOOLS - PUBLIC', 'Bristol', 'Bristol Warren Regional Schools', '2 Hour Delay', 'delayed', true],
      ['SCHOOLS - PUBLIC', 'Cranston', 'Cranston Public Schools', 'Closed', 'closed', false]
    ]
  );
});

test('an empty list is "no closings", but a changed page is "unavailable"', async () => {
  const empty = PAGE.replace(/<TR><TD CLASS="orgname"[\s\S]*<\/TABLE>/, '</TABLE>');
  assert.deepEqual(parseClosings(empty).entries, []);
  assert.throws(() => parseClosings('<html><body>We moved!</body></html>'), /Unexpected/);
  const down = await closings(async () => new Response('<html>moved</html>', { status: 200 }));
  assert.equal(down.available, false);
  const ok = await closings(async () => new Response(PAGE, { status: 200 }));
  assert.equal(ok.available, true);
  assert.equal(ok.schoolCount, 2);
  assert.equal(ok.home.length, 1);
});

test('status text is sorted into closed, delayed, early dismissal or notice', () => {
  assert.equal(closingKind('Closed'), 'closed');
  assert.equal(closingKind('2 Hour Delay'), 'delayed');
  assert.equal(closingKind('Early Dismissal 11:30'), 'early');
  assert.equal(closingKind('Evening activities cancelled'), 'closed');
  assert.equal(closingKind('No bingo Wednesday'), 'notice');
});
