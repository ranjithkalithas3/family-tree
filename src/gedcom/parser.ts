export interface Individual {
  id: string; givenName: string; surname: string;
  sex: 'M' | 'F' | 'U';
  birthDate?: string; birthPlace?: string; deathDate?: string; deathPlace?: string;
  deceased: boolean; famc?: string; fams: string[];
}
export interface Family {
  id: string; husband?: string; wife?: string; children: string[];
  marriageDate?: string; marriagePlace?: string; marriageStatus?: string;
}
export interface GedcomData {
  individuals: Map<string, Individual>;
  families: Map<string, Family>;
}

function normalizeGedcom(text: string): string {
  let t = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const newlineCount = (t.match(/\n/g) || []).length;
  const hasRecords = /\s0\s+(@\w+@\s+)?(INDI|FAM|HEAD|TRLR|SUBM)\b/.test(t);

  // If pasted/copied flattened into spaces, re-insert newlines before tags
  if (newlineCount < 20 && hasRecords) {
    t = t
      .replace(/\s+(?=0\s+(?:@\w+@\s+)?(?:HEAD|SUBM|INDI|FAM|TRLR)\b)/g, '\n')
      .replace(/\s+(?=1\s+(?:NAME|SEX|BIRT|DEAT|FAMC|FAMS|HUSB|WIFE|CHIL|MARR|CHAN|_MSTAT)\b)/g, '\n')
      .replace(/\s+(?=2\s+(?:TYPE|GIVN|SURN|DATE|PLAC|VERS|FORM|NAME|CORP|TIME)\b)/g, '\n');
  }
  return t;
}

export function parseGedcom(text: string): GedcomData {
  const individuals = new Map<string, Individual>();
  const families = new Map<string, Family>();
  const lines = normalizeGedcom(text).split('\n');

  let rec: any = null;
  let type: 'INDI' | 'FAM' | null = null;
  let event: string | null = null;

  const flush = () => {
    if (!rec) return;
    if (type === 'INDI') individuals.set(rec.id, rec);
    if (type === 'FAM') families.set(rec.id, rec);
    rec = null; type = null; event = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const m = line.match(/^(\d+)\s+(@\w+@\s+)?(\S+)(?:\s+(.*))?$/);
    if (!m) continue;

    const level = +m[1];
    const xref = m[2]?.trim();
    const tag = m[3];
    const value = (m[4] ?? '').trim();

    if (level === 0) {
      flush();
      if (tag === 'INDI' && xref) {
        type = 'INDI';
        rec = { id: xref, givenName: '', surname: '', sex: 'U', deceased: false, fams: [] };
      } else if (tag === 'FAM' && xref) {
        type = 'FAM';
        rec = { id: xref, children: [] };
      }
      continue;
    }

    if (!rec) continue;

    if (type === 'INDI') {
      if (level === 1) {
        event = null;
        if (tag === 'NAME') {
          const n = value.match(/^(.*?)\s*\/(.*?)\//);
          if (n) { rec.givenName = n[1].trim(); rec.surname = n[2].trim(); }
          else rec.givenName = value;
        } else if (tag === 'SEX') rec.sex = value;
        else if (tag === 'BIRT') event = 'BIRT';
        else if (tag === 'DEAT') { event = 'DEAT'; rec.deceased = true; }
        else if (tag === 'FAMC') rec.famc = value;
        else if (tag === 'FAMS') rec.fams.push(value);
      } else if (level === 2) {
        if (tag === 'GIVN') rec.givenName = value;
        else if (tag === 'SURN') rec.surname = value;
        else if (event === 'BIRT' && tag === 'DATE') rec.birthDate = value;
        else if (event === 'BIRT' && tag === 'PLAC') rec.birthPlace = value;
        else if (event === 'DEAT' && tag === 'DATE') rec.deathDate = value;
        else if (event === 'DEAT' && tag === 'PLAC') rec.deathPlace = value;
      }
    } else if (type === 'FAM') {
      if (level === 1) {
        event = null;
        if (tag === 'HUSB') rec.husband = value;
        else if (tag === 'WIFE') rec.wife = value;
        else if (tag === 'CHIL') rec.children.push(value);
        else if (tag === 'MARR') event = 'MARR';
        else if (tag === '_MSTAT') rec.marriageStatus = value;
      } else if (level === 2 && event === 'MARR') {
        if (tag === 'DATE') rec.marriageDate = value;
        else if (tag === 'PLAC') rec.marriagePlace = value;
      }
    }
  }

  flush();
  return { individuals, families };
}
