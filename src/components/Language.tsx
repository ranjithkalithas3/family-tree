import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { toTamil, remember, askGoogle } from '../lib/tamil';

const UI: Record<string, string> = Object.fromEntries(`Tree=குடும்ப மரம்|Family Tree=குடும்ப மரம்|Home=முகப்பு|Add me=என்னைச் சேர்|My profile=என் விவரம்|Approvals=ஒப்புதல்கள்|Reports=அறிக்கைகள்|Settings=அமைப்புகள்|Import=இறக்குமதி|Login=உள்நுழை|Sign in=உள்நுழை|Sign out=வெளியேறு|Continue with Google=Google மூலம் தொடர்க|Email=மின்னஞ்சல்|Password=கடவுச்சொல்|People=நபர்கள்|Families=குடும்பங்கள்|Name=பெயர்|Gender=பாலினம்|Male=ஆண்|Female=பெண்|Unknown=தெரியாது|Husband=கணவர்|Wife=மனைவி|Father=தந்தை|Mother=தாய்|Parents=பெற்றோர்|Spouse=துணைவர்|Spouses=துணைவர்கள்|Siblings=உடன்பிறந்தோர்|Children=பிள்ளைகள்|Grandchildren=பேரப்பிள்ளைகள்|Son=மகன்|Daughter=மகள்|Born=பிறப்பு|Died=இறப்பு|Age=வயது|Birth date=பிறந்த தேதி|Birth place=பிறந்த இடம்|Death date=இறந்த தேதி|Notes=குறிப்புகள்|Edit=திருத்து|Delete=நீக்கு|Save=சேமி|Cancel=ரத்து|View=பார்|Search=தேடு|Add person=நபரைச் சேர்|My family=என் குடும்பம்|Add another child=மேலும் ஒரு பிள்ளை|Save family=குடும்பத்தைச் சேமி|View as tree root=இவரிலிருந்து மரம்|Generation=தலைமுறை|Gen=தலைமுறை|All generations=அனைத்து தலைமுறைகளும்|Full tree=முழு மரம்|Life=வாழ்க்கை|LIFE=வாழ்க்கை|Grandchildren=பேரப்பிள்ளைகள்|Great-grandchildren=கொள்ளுப் பேரப்பிள்ளைகள்|Marriage date=திருமண தேதி|Marriage date (optional)=திருமண தேதி (விருப்பம்)|Save date=தேதியைச் சேமி|Unlink=இணைப்பை நீக்கு|Unlink wife=மனைவியின் இணைப்பை நீக்கு|Unlink husband=கணவரின் இணைப்பை நீக்கு|Unlink spouse=துணைவரின் இணைப்பை நீக்கு|No results found=முடிவுகள் எதுவும் இல்லை|No matches found=பொருத்தங்கள் இல்லை|This person is living=இவர் உயிருடன் உள்ளார்|Yes, this is me=ஆம், இது நான்தான்|Export=ஏற்றுமதி|Make admin=நிர்வாகியாக்கு|Remove admin=நிர்வாகி நீக்கு|Name theriyala=பெயர் தெரியவில்லை|Add another wife=மேலும் ஒரு மனைவி|Add another husband=மேலும் ஒரு கணவர்|Add parents / spouse / children=பெற்றோர் / துணைவர் / பிள்ளைகளைச் சேர்|Sons and daughters=மகன்கள் மற்றும் மகள்கள்|Great-grandchildren=கொள்ளுப் பேரப்பிள்ளைகள்|S.No=வ.எண்|Family tree=குடும்ப மரம்|Clear=அழி|Zoom=பெரிதாக்கு|Photo=புகைப்படம்|Sex=பாலினம்|Surname=குடும்பப் பெயர்|Given name=பெயர்|Delete wife=மனைவியை நீக்கு|Delete husband=கணவரை நீக்கு|Delete son=மகனை நீக்கு|Delete daughter=மகளை நீக்கு|Delete child=பிள்ளையை நீக்கு|Add father=தந்தையைச் சேர்|Add mother=தாயைச் சேர்|Add father / mother=தந்தை / தாயைச் சேர்|Not selected=தேர்வு செய்யவில்லை|Change=மாற்று|Father (optional)=தந்தை|Registered users=பதிவு செய்த பயனர்கள்|Admins=நிர்வாகிகள்|Admin=நிர்வாகி|Super admin=தலைமை நிர்வாகி|User=பயனர்|Families: all=குடும்பங்கள்: அனைத்தும்|Loading...=ஏற்றப்படுகிறது...|Loading tree...=மரம் ஏற்றப்படுகிறது...|Pinch / scroll to zoom · Drag to pan · Tap a person for options or details · + / − opens or closes a branch=பெரிதாக்க விரல்களால் விரிக்கவும் · நகர்த்த இழுக்கவும் · விவரத்திற்கு நபரைத் தொடவும் · + / − கிளையைத் திறக்கும் / மூடும்|Back=பின் செல்|Generation view=தலைமுறைப் பார்வை|Add person=நபரைச் சேர்|Descendant report=வழித்தோன்றல் அறிக்கை|Generation summary=தலைமுறைச் சுருக்கம்|Select root person=மூல நபரைத் தேர்ந்தெடுக்கவும்|Whose family? (leave empty for the whole tree)=யாருடைய குடும்பம்? (முழு மரத்திற்கு காலியாக விடவும்)|Export=ஏற்றுமதி|Export GEDCOM=GEDCOM ஏற்றுமதி|Export CSV=CSV ஏற்றுமதி|Print / Save PDF=அச்சிடு / PDF சேமி|No family data yet=குடும்பத் தரவு இல்லை|An admin needs to import the GEDCOM file to get started.=தொடங்க நிர்வாகி GEDCOM கோப்பை இறக்குமதி செய்ய வேண்டும்.|People list=நபர்கள் பட்டியல்|Families list=குடும்பங்கள் பட்டியல்|Quick actions=விரைவு செயல்கள்|View Tree=மரத்தைப் பார்|No pending requests.=நிலுவை கோரிக்கைகள் இல்லை.|Pending Approvals=நிலுவை ஒப்புதல்கள்|Approve=ஒப்புதல் அளி|Decline=நிராகரி|Show details=விவரங்களைக் காட்டு|Add family details=குடும்ப விவரங்களைச் சேர்|View profile=சுயவிவரத்தைப் பார்|Unconnected people=இணைக்கப்படாத நபர்கள்|Connected people=இணைக்கப்பட்ட நபர்கள்|All people=அனைத்து நபர்களும்|All generations=அனைத்து தலைமுறைகளும்|Full sibling=உடன்பிறந்தவர்|Half sibling=ஒன்றுவிட்ட உடன்பிறந்தவர்|Birth date cannot be in the future.=பிறந்த தேதி எதிர்காலத்தில் இருக்க முடியாது.|Add a person=ஒரு நபரைச் சேர்|Add a relative=உறவினரைச் சேர்|Given name=முதல் பெயர்|Surname=குடும்பப் பெயர்|Birth date=பிறந்த தேதி|Birth place=பிறந்த இடம்|Death date=இறந்த தேதி|Death place=இறந்த இடம்|This person is living=இந்த நபர் உயிருடன் உள்ளார்|Photo=புகைப்படம்|Submit=சமர்ப்பி|Submit for approval=ஒப்புதலுக்கு சமர்ப்பி|Propose edit=திருத்தத்தை முன்மொழி|Propose add relative=உறவினரைச் சேர்க்க முன்மொழி|Data quality checks=தரவு தரச் சரிபார்ப்புகள்|Missing surname=குடும்பப் பெயர் இல்லை|Unknown gender=பாலினம் தெரியவில்லை|Missing birth date=பிறந்த தேதி இல்லை|Unconnected people=இணைக்கப்படாத நபர்கள்|View existing=ஏற்கனவே உள்ளதைப் பார்|Add anyway=இருந்தாலும் சேர்|Clear filter=வடிகட்டியை நீக்கு|No people match these filters. Try clearing the search or changing the filters.=இந்த வடிகட்டிகளுக்கு நபர்கள் இல்லை. தேடலை நீக்கவும் அல்லது வடிகட்டிகளை மாற்றவும்.|Welcome=வரவேற்கிறோம்|No family data yet=குடும்பத் தரவு இல்லை|An admin needs to import the GEDCOM file to get started.=தொடங்க நிர்வாகி GEDCOM கோப்பை இறக்குமதி செய்ய வேண்டும்.|Quick actions=விரைவு செயல்கள்|My pending=எனது நிலுவை|Declined=நிராகரிக்கப்பட்டது|Declined requests=நிராகரிக்கப்பட்ட கோரிக்கைகள்|Clear all=அனைத்தையும் அழி|Dismiss=மறை|Reason=காரணம்|Pending my requests=எனது நிலுவைக் கோரிக்கைகள்|You’re not in the tree yet=நீங்கள் இன்னும் குடும்ப மரத்தில் இல்லை|You are not in the tree yet=நீங்கள் இன்னும் குடும்ப மரத்தில் இல்லை|Add me to the tree=என்னை குடும்ப மரத்தில் சேர்|No pending requests to review.=மதிப்பாய்வு செய்ய நிலுவைக் கோரிக்கைகள் இல்லை.|Only admins can approve requests.=நிர்வாகிகள் மட்டுமே கோரிக்கைகளுக்கு ஒப்புதல் அளிக்க முடியும்.|Show incomplete records=முழுமையற்ற பதிவுகளைக் காட்டு|No people found=நபர்கள் எவரும் இல்லை|Connected=இணைக்கப்பட்டது|Unconnected=இணைக்கப்படவில்லை|All=அனைத்தும்|Unknown sex=பாலினம் தெரியவில்லை|deceased=இறந்தவர்|Delete person=நபரை நீக்கு|Delete only=இவரை மட்டும் நீக்கு|Delete subtree=கீழ் தலைமுறையினருடன் நீக்கு|Only the connection is removed. Both people stay in the tree.=இணைப்பு மட்டும் நீக்கப்படும். இருவரும் குடும்ப மரத்தில் இருப்பார்கள்.|Type DELETE to confirm:=உறுதிப்படுத்த DELETE எனத் தட்டச்சு செய்யவும்:|Submitted for admin approval=நிர்வாக ஒப்புதலுக்கு சமர்ப்பிக்கப்பட்டது|Tamil name saved=தமிழ் பெயர் சேமிக்கப்பட்டது|Save Tamil name=தமிழ் பெயரைச் சேமி|Use automatic spelling=தானியங்கி எழுத்தாக்கத்தைப் பயன்படுத்து|Manual Tamil spelling cleared; automatic spelling is now shown.=கைமுறை தமிழ் எழுத்தாக்கம் நீக்கப்பட்டது; இப்போது தானியங்கி எழுத்தாக்கம் காட்டப்படுகிறது.|Data quality checks help find incomplete records.=முழுமையற்ற பதிவுகளைக் கண்டறிய இந்தச் சரிபார்ப்புகள் உதவும்.|Select root person=மூல நபரைத் தேர்ந்தெடுக்கவும்|Generation summary=தலைமுறைச் சுருக்கம்|Descendant report=வழித்தோன்றல் அறிக்கை|Data quality checks=தரவு தரச் சரிபார்ப்புகள்|Missing surname=குடும்பப் பெயர் இல்லை|Missing birth date=பிறந்த தேதி இல்லை|View=பார்|View person=நபரைப் பார்|Show details=விவரங்களைக் காட்டு|Approve this request?=இந்தக் கோரிக்கைக்கு ஒப்புதல் அளிக்கவா?|Decline=நிராகரி|Search by name…=பெயர் மூலம் தேடு…|Search family=குடும்பத்தைத் தேடு|Search name or e-mail=பெயர் அல்லது மின்னஞ்சலைத் தேடு|Pinch or scroll to zoom · Drag to pan · Tap a person · + / − expands branches=பெரிதாக்க விரல்களால் விரிக்கவும் அல்லது உருட்டவும் · நகர்த்த இழுக்கவும் · நபரைத் தொடவும் · + / − கிளைகளை விரிக்கும்|Select all=அனைத்தையும் தேர்ந்தெடு|visible people=காணப்படும் நபர்கள்|Delete selected=தேர்ந்தெடுத்தவர்களை நீக்கு|Deleting…=நீக்கப்படுகிறது…|Recent bulk-delete audit=சமீபத்திய மொத்த நீக்கப் பதிவு|people=நபர்கள்|Permanently delete=நிரந்தரமாக நீக்கு|selected people=தேர்ந்தெடுத்த நபர்கள்|Related family links will be removed.=தொடர்புடைய குடும்ப இணைப்புகள் நீக்கப்படும்.|An audit snapshot will be retained.=தணிக்கைப் பதிவு சேமிக்கப்படும்.|Type DELETE to permanently delete these=இவர்களை நிரந்தரமாக நீக்க DELETE எனத் தட்டச்சு செய்யவும்|This cannot be undone from the app.=செயலியில் இதை மீட்டெடுக்க முடியாது.|An audit record was saved.=தணிக்கைப் பதிவு சேமிக்கப்பட்டது.|Data quality filter:=தரவு தர வடிகட்டி:|Counts only the chosen root person and descendants, not everyone in the tree.=தேர்ந்தெடுத்த மூல நபர் மற்றும் அவரது வழித்தோன்றல்களின் எண்ணிக்கை மட்டுமே; முழு மரத்தின் எண்ணிக்கை அல்ல.|Select=தேர்ந்தெடு|All people=அனைத்து நபர்களும்|Filter by generation=தலைமுறைப்படி வடிகட்டு|No root person found.=மூல நபர் கிடைக்கவில்லை.|Could not build tree from that person.=அந்த நபரிலிருந்து குடும்ப மரத்தை உருவாக்க முடியவில்லை.|Failed to load=ஏற்ற முடியவில்லை|No family data. An admin needs to import the GEDCOM file first.=குடும்பத் தரவு இல்லை. தொடங்க நிர்வாகி GEDCOM கோப்பை இறக்குமதி செய்ய வேண்டும்.|No matching people. Clear the search or adjust the filters.=பொருந்தும் நபர்கள் இல்லை. தேடலை நீக்கவும் அல்லது வடிகட்டிகளை மாற்றவும்.|Only admins can approve requests.=நிர்வாகிகள் மட்டுமே கோரிக்கைகளை அங்கீகரிக்க முடியும்.|Type DELETE to confirm.=உறுதிப்படுத்த DELETE எனத் தட்டச்சு செய்யவும்.|This cannot be undone from the app.=செயலியில் இதை மீட்டெடுக்க முடியாது.|Tamil spellings=தமிழ் எழுத்தாக்கங்கள்|Signed in as=உள்நுழைந்துள்ளீர்கள்|Your access=உங்கள் அணுகல்|Search name or e-mail=பெயர் அல்லது மின்னஞ்சலைத் தேடவும்|These checks help find incomplete records. Select a count to open the matching people list.=முழுமையற்ற பதிவுகளைக் கண்டறிய இந்தச் சரிபார்ப்புகள் உதவும். எண்ணிக்கையைத் தேர்ந்தெடுத்தால் பொருந்தும் நபர்கள் பட்டியல் திறக்கும்.|Pending Approvals=நிலுவையிலுள்ள ஒப்புதல்கள்|No pending requests to review.=மதிப்பாய்வு செய்ய நிலுவைக் கோரிக்கைகள் இல்லை.|Reason: =காரணம்: |Make admin=நிர்வாகியாக்கு|Remove admin=நிர்வாகி உரிமையை நீக்கு|Show details=விவரங்களைக் காட்டு|Approve this request?=இந்தக் கோரிக்கைக்கு ஒப்புதல் அளிக்கவா?|Set or change my password=எனது கடவுச்சொல்லை அமைக்கவும் அல்லது மாற்றவும்|This is for this site only. Do not reuse your Gmail password.=இது இந்தத் தளத்திற்கு மட்டுமே. உங்கள் Gmail கடவுச்சொல்லை மீண்டும் பயன்படுத்த வேண்டாம்.|New password=புதிய கடவுச்சொல்|Type it again=மீண்டும் தட்டச்சு செய்யவும்|Save password=கடவுச்சொல்லைச் சேமி|Admins only.=நிர்வாகிகளுக்கு மட்டும்.|Reason for declining (shown to submitter):=நிராகரிப்பதற்கான காரணம் (கோரிக்கை அனுப்பியவருக்குக் காட்டப்படும்):|Add as:=இவ்வாறு சேர்க்கவும்:|selected person=தேர்ந்தெடுக்கப்பட்ட நபர்|Person:=நபர்:|removed=நீக்கப்பட்டது|Given name:=முதல் பெயர்:|Surname:=குடும்பப் பெயர்:|Sex:=பாலினம்:|Born:=பிறந்தது:|Died:=இறந்தது:|Birth place:=பிறந்த இடம்:|Death place:=இறந்த இடம்:|Photo:=புகைப்படம்:|Generation filter paused while showing unconnected people. Your previous selection will be restored when you switch back.=இணைக்கப்படாத நபர்களைக் காட்டும்போது தலைமுறை வடிகட்டி தற்காலிகமாக நிறுத்தப்படும். மீண்டும் முந்தைய நிலைக்குத் திரும்பும்போது உங்கள் முந்தைய தேர்வு மீண்டும் செயல்படும்.|The generation filter applies to the family tree only.=தலைமுறை வடிகட்டி குடும்ப மரத்திற்கு மட்டுமே பொருந்தும்.|The unconnected-people list below is separate; your selected generation is preserved.=கீழே உள்ள இணைக்கப்படாத நபர்களின் பட்டியல் தனியாகக் காட்டப்படும்; நீங்கள் தேர்ந்தெடுத்த தலைமுறை வடிகட்டி சேமிக்கப்பட்டிருக்கும்.|For readability, Fit folds deeper branches. Use the + controls on a person to expand them.=எளிதாகப் பார்ப்பதற்காக, பொருத்து வசதி ஆழமான கிளைகளை மடக்கும். அவற்றை விரிக்க நபரின் + குறியைத் தேர்ந்தெடுக்கவும்.|No pending requests to review.=மதிப்பாய்வு செய்ய நிலுவைக் கோரிக்கைகள் இல்லை.|Only admins can approve requests.=நிர்வாகிகள் மட்டுமே கோரிக்கைகளுக்கு ஒப்புதல் அளிக்க முடியும்.|Error:=பிழை:|Reports=அறிக்கைகள்|Select root person=மூல நபரைத் தேர்ந்தெடுக்கவும்|Generation summary=தலைமுறைச் சுருக்கம்|Descendant report=வழித்தோன்றல் அறிக்கை|Data quality checks=தரவு தரச் சரிபார்ப்புகள்|These checks help find incomplete records. Select a count to open the matching people list.=முழுமையற்ற பதிவுகளைக் கண்டறிய இந்தச் சரிபார்ப்புகள் உதவும். எண்ணிக்கையைத் தேர்ந்தெடுத்தால் பொருந்தும் நபர்கள் பட்டியல் திறக்கும்.|Missing surname=குடும்பப் பெயர் இல்லை|Unknown gender=பாலினம் தெரியவில்லை|Missing birth date=பிறந்த தேதி இல்லை|Whose family? (leave empty for the whole tree)=யாருடைய குடும்பம்? (முழு மரத்திற்கு காலியாக விடவும்)|Export GEDCOM=GEDCOM ஏற்றுமதி|Export CSV=CSV ஏற்றுமதி|Print / Save PDF=அச்சிடு / PDF சேமி|Family tree=குடும்ப மரம்|Signed in as=உள்நுழைந்துள்ளீர்கள்|Your access=உங்கள் அணுகல்|Tamil spellings=தமிழ் எழுத்தாக்கங்கள்|Registered users=பதிவு செய்த பயனர்கள்|Admins=நிர்வாகிகள்|Make admin=நிர்வாகியாக்கு|Remove admin=நிர்வாகி உரிமையை நீக்கு|Show details=விவரங்களைக் காட்டு|Add as:=இவ்வாறு சேர்க்கவும்:|Person:=நபர்:|selected person=தேர்ந்தெடுக்கப்பட்ட நபர்|removed=நீக்கப்பட்டது|Given name=முதல் பெயர்|Surname=குடும்பப் பெயர்|Sex=பாலினம்|Born=பிறந்தது|Birth place=பிறந்த இடம்|Died=இறந்தது|Death place=இறந்த இடம்|Notes=குறிப்புகள்|Photo=புகைப்படம்|Approve=ஒப்புதல் அளி|Decline=நிராகரி|View person=நபரைப் பார்|View=பார்`.split('|').map(x => x.split('=')));
const isTamil = () => { try { return localStorage.getItem('lang') === 'ta'; } catch { return false; } };

// translates the text already on screen, so every page is covered
export default function Language() {
  const [tamil, setTamil] = useState(isTamil);
  const [version, setVersion] = useState(0); // bumps when a Tamil name is saved
  useEffect(() => {
    const refresh = () => setVersion(v => v + 1);
    window.addEventListener('tamil-names', refresh);
    return () => window.removeEventListener('tamil-names', refresh);
  }, []);
  useEffect(() => {
    if (!tamil) return;
    let observer: MutationObserver | undefined;
    let stopped = false;
    const changed = new Map<Node, { en: string; ta: string }>(); // to switch back without reloading
    (async () => {
      // Use the public view: clients intentionally cannot SELECT persons directly.
      const res: any = await supabase.from('public_persons').select('given_name,surname,given_name_ta,surname_ta');
      if (stopped) return;
      const names = new Set<string>();
      const saved: [string, string][] = [];
      for (const p of res.data ?? []) {
        if (p.given_name_ta && p.given_name && !/[A-Za-z]/.test(p.given_name_ta))
          saved.push([p.given_name, p.given_name_ta]);
        if (p.surname_ta && p.surname && !/[A-Za-z]/.test(p.surname_ta))
          saved.push([p.surname, p.surname_ta]);
        (p.given_name?.match(/[A-Za-z]+/g) ?? []).forEach((w: string) => names.add(w));
        (p.surname?.match(/[A-Za-z]+/g) ?? []).forEach((w: string) => names.add(w));
      }
      const words = await supabase.from('name_words').select('en,ta');
      remember(words.data ?? []);
      await askGoogle([...names]);
      if (stopped) return;
      for (const p of res.data ?? []) {
        if (p.given_name && p.surname && p.given_name_ta && p.surname_ta)
          saved.push([p.given_name + ' ' + p.surname, p.given_name_ta + ' ' + p.surname_ta]);
      }
      saved.sort((a, b) => b[0].length - a[0].length);
      const translate = (node: Node) => {
        const text = node.nodeValue ?? '';
        const parent = node.parentElement;
        if (!/[A-Za-z]/.test(text) || text.includes('@') || !parent || parent.closest('[data-no-translate]') || ['SCRIPT', 'STYLE', 'TEXTAREA'].includes(parent.tagName)) return;
        const label = text.trim().match(/^(\d+)(?:st|nd|rd|th) (wife|husband|spouse|child name|child)$/i);
        const child = text.trim().match(/^(Son|Daughter|Child|wife|husband) of (.+)$/);
        const word: Record<string, string> = { wife: 'மனைவி', husband: 'கணவர்', spouse: 'துணைவர்', child: 'பிள்ளை', 'child name': 'பிள்ளையின் பெயர்', Son: 'மகன்', Daughter: 'மகள்', Child: 'பிள்ளை' };
        if (label) { node.nodeValue = `${label[1]}-வது ${word[label[2].toLowerCase()]}`; return; }
        if (child) {
          const who = child[2].replace(/[A-Za-z]+/g, w => names.has(w) ? toTamil(w) : w);
          node.nodeValue = `${who} அவர்களின் ${word[child[1]]}`; return;
        }
        const m = text.match(/^([^A-Za-z]*)(.*?)([\s:*]*(?:\([^)]*\))?[\s:]*)$/s);
        let next = m && UI[m[2]] ? m[1] + UI[m[2]] + m[3] : text;
        if (next === text) {
          saved.forEach(([en, ta]) => {
            const safe = en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            next = next.replace(new RegExp(`(?<![A-Za-z])${safe}(?![A-Za-z])`, 'g'), ta);
          });
          // Translate known UI phrases anywhere in a text node, not only
          // when the whole node is exactly one label. This covers list headings
          // with counts, dynamic relationship labels and optional field hints.
          Object.keys(UI).sort((a, b) => b.length - a.length).forEach(key => {
            const safe = key.split('').map(ch => '.*+?^${}()|[]\\'.includes(ch) ? '\\' + ch : ch).join('');
            next = next.replace(new RegExp('(?<![A-Za-z])' + safe + '(?![A-Za-z])', 'gi'), UI[key]);
          });
          next = next.replace(/[A-Za-z]+/g, w => names.has(w) ? toTamil(w) : UI[w] ?? UI[Object.keys(UI).find(k => k.toLowerCase() === w.toLowerCase()) ?? ''] ?? w);
        }
        if (next !== text) node.nodeValue = next;
      };
      const convert = (node: Node) => {
        const en = node.nodeValue ?? '';
        if (changed.get(node)?.ta === en) return; // our own change
        translate(node);
        if (node.nodeValue !== en) changed.set(node, { en, ta: node.nodeValue ?? '' });
      };
      function placeholders() {
        const map: Record<string, string> = { 'Search by name…': 'பெயர் மூலம் தேடு…', 'Search': 'தேடு', 'Search family': 'குடும்பத்தைத் தேடு',
          'Type a name to search': 'பெயரைத் தட்டச்சு செய்து தேடு', 'Search name or e-mail': 'பெயர் அல்லது மின்னஞ்சல்', 'Search English name': 'ஆங்கிலப் பெயர்' };
        document.querySelectorAll<HTMLInputElement>('input[placeholder]').forEach(i => {
          if (map[i.placeholder]) { i.dataset.en = i.placeholder; i.placeholder = map[i.placeholder]; }
        });
      }
      const walk = (root: Node) => {
        if (root.nodeType === Node.TEXT_NODE) return convert(root);
        root.childNodes.forEach(walk);
      };
      walk(document.body);
      placeholders();
      observer = new MutationObserver(list => (placeholders(), list.forEach(r => r.type === 'characterData' ? convert(r.target) : r.addedNodes.forEach(walk))));
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    })();
    return () => {
      stopped = true;
      observer?.disconnect();
      document.querySelectorAll<HTMLInputElement>('input[data-en]').forEach(i => { i.placeholder = i.dataset.en!; delete i.dataset.en; });
      changed.forEach(({ en, ta }, node) => { if (node.nodeValue === ta) node.nodeValue = en; });
    };
  }, [tamil, version]);

  return (
    <button type="button" className="lang-button" onClick={() => {
      try { localStorage.setItem('lang', tamil ? 'en' : 'ta'); } catch { /* choice is just not remembered */ }
      setTamil(!tamil);
    }}>{tamil ? 'English' : 'தமிழ்'}</button>
  );
}
