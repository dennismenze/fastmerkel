/*
 * Fastmerkel content filter - plain word lists and patterns, no AI.
 *
 *   Words   sexual, vulgar, violent or disgusting words, slurs and political
 *           words (politicians, parties, elections, government ...) never appear
 *           in generated pairs, search results, classics or the community list.
 *   Images  no pictures are looked up for sensitive words (bathing, shower, bare
 *           body parts ...), and a candidate picture is dropped when its Wikipedia
 *           article, its Wikimedia Commons categories, its file name or its
 *           Openverse flags point to nudity, sex, gore, medical shock images or
 *           politics.
 *
 * Lists work on lowercase text. A stem matches anywhere inside a word ("^" = at
 * the start of a word); EXCEPTIONS are innocent words that merely contain a stem
 * (Marsch, gleiche ...). Nothing here can look at pixels, so a picture whose
 * metadata gives no hint can still get through.
 *
 * tools/build_dictionary.py reads STEMS / EXACT / EXCEPTIONS from this file
 * (through Node), so the offline word pool follows the same rules.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FastmerkelSafety = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ words
  const STEMS = [
    // sexual / vulgar
    'fick', 'fotz', 'pimmel', 'penis', 'vagina', 'vulva', 'klitoris', 'sperma', 'ejakul', 'orgasm',
    'wichs', 'wixx', 'masturb', 'onanie', 'porno', '^erotik', '^erotisch', '^nackt', 'halbnackt',
    'splitternackt', 'barbusig', '^busen', 'titte', 'möse', 'muschi', '^arsch', 'arschloch', 'arschgeige',
    'arschkriech', 'schwanz', 'bumsen', 'poppen', '^hure', 'nutte', 'bordell', 'schlampe', '^furz',
    'schwuchtel', 'krüppel', '^geil', '^bums', 'schiss', '^pups', '^rülps', '^speib', '^sperm',
    '^kiff', 'bekifft', 'gekifft', 'heroin', 'kokain', 'drogenstrich', 'drogenszene',
    'flittchen', 'dirne', 'sexual', 'sexuell', 'sexy', 'sexis', 'sexshop', 'sexfilm', 'geschlechtsverkehr',
    'beischlaf', 'koitus', 'fellatio', 'cunnilingus', 'sodomie', 'inzest', 'pädophil', 'vergewalt',
    'notzucht', 'missbrauch', 'prostitu', 'zuhälter', 'stripper', 'striptease', 'dildo', 'kondom',
    'fetisch', 'bdsm', 'bondage', 'gangbang', '^hoden', 'schamhaar',
    'fuck', 'shit', 'bitch', 'pussy', 'whore', 'slut', 'nigger', 'nigga', 'cunt',
    // violence / death / hate
    'mord', 'mörder', 'töten', 'tötung', 'ermord', '^erschiess', '^erschoss', '^erschlag', 'totschlag', 'totschläg',
    '^erstech', '^erstich', '^erhäng', '^erwürg', 'erdrossel', 'erdolch', 'hinricht', 'enthaupt', 'folter',
    'massaker', 'blutbad', 'gemetzel', 'gaskammer', 'attentat',
    'amoklauf', 'terroranschlag', 'bluttat', 'blutrünst', 'blutrache', 'blutvergiess', 'bombenanschlag', 'bombenleger', 'suizid', 'kopfschuss', 'genickschuss', 'schusswunde',
    'leiche', 'leichnam', 'kadaver', 'verwes', 'obduktion', 'autopsie', 'amputation', 'amputier',
    'genozid', 'holocaust', 'auschwitz', 'konzentrationslager', 'nazi', 'hitler', 'swast', 'hakenkreuz',
    'neger', 'zigeuner', 'kanake', 'untermensch',
    // disgusting / medical shock
    '^eiter', 'eitrig', 'abszess', 'geschwür', 'furunkel', '^erbrech', '^erbroch', 'kotz', 'kack', 'scheiss',
    'durchfall', 'stuhlgang', 'exkrement', 'fäkal', 'piss', '^rotz', 'hämorrhoid', 'syphilis', 'tripper',
    'gonorrh', 'menstru', 'gangrän', 'nekrose', 'geschwulst', 'pustel', 'wundbrand',
    // politics: general words
    'politik', 'politisch', 'partei', 'wahlkampf', 'wahlkreis', 'wahlrecht', 'wahlplakat', 'wahlprogramm',
    'wahlergebnis', 'stichwahl', 'bundestagswahl', 'landtagswahl', 'kommunalwahl', 'europawahl',
    'wahlurne', 'wahlzettel', 'wahlbeteiligung', 'wahlsieg', 'wahllokal', 'wahlhelfer', 'stimmzettel',
    'volksentscheid', 'volksabstimmung', 'referendum', 'bundestag', 'bundesrat', 'bundeskanzler',
    'bundespräsident', 'bundesregierung', 'bundesminister', 'landesregierung', 'landtag', 'ministerpräsident',
    'abgeordnet', 'parlament', 'koalition', 'opposition', 'regierung', 'kanzler', 'minister', '^senat',
    'senator', 'präsident', 'reichstag', 'reichskanzler', 'sozialdemokrat', 'christdemokrat', 'kommunis',
    'sozialis', 'demokrat', 'revolution', 'republikan', 'faschis', 'rechtsextrem', 'linksextrem', 'populis', 'nationalis', 'diktator', 'diktatur',
    'regime', 'propaganda', 'brexit', 'pegida', 'reichsbürger', 'querdenk', 'wutbürger', 'antifa', 'nsdap',
    'gestapo', 'stasi', 'wehrmacht',
    // politics: politicians (names that are not ordinary words)
    'merkel', 'scholz', 'steinmeier', 'gauck', 'schäuble', 'kiesinger', 'adenauer', 'honecker', 'ulbricht',
    'stalin', 'mussolini', 'putin', 'obama', 'biden', 'macron', 'erdogan', 'erdoğan', 'selenskyj',
    'selenski', 'zelensky', 'netanjahu', 'netanyahu', 'gaddafi', 'saddam', 'chomeini', 'khomeini',
    'mubarak', 'mugabe', 'bolsonaro', 'lukaschenko', 'kaczynski', 'berlusconi', 'thatcher', 'reagan',
    'churchill', 'gorbatschow', 'gorbachev', 'jelzin', 'yeltsin', 'pinochet', 'söder', 'habeck', 'baerbock',
    'seehofer', 'nahles', 'özdemir', 'klingbeil', 'wagenknecht', 'laschet', 'altmaier', 'röttgen',
    'lambrecht', 'wissing', 'buschmann', 'faeser', 'genscher', 'weizsäcker', 'gysi'
  ];

  // whole words (or whole compound parts) that are too short or ambiguous as stems
  const EXACT = ['sex', 'kot', 'anal', 'aids', 'mongo', 'anus', 'titt', 'popo', 'wank', 'wanker',
    'lenin', 'lenins', 'assad', 'assads', 'weidel',
    'wahlen', 'trump', 'merz', 'mao', 'orban', 'orbán', 'lindner', 'castro', 'nato', 'cdu', 'csu', 'spd', 'fdp', 'afd',
    'npd', 'kpd', 'ddr', 'spahn', 'pistorius'];

  // innocent words that contain one of the stems above
  const EXCEPTIONS = [
    'marsch', 'warsch', 'harsch', 'barsch', 'parsch', 'karsch', 'tarsch', 'garsch',   // arsch
    'gleich', 'schleich', 'bleich',                                                   // leiche
    'rhoden', 'schmoden', 'protz', 'kotzebue', 'mordent', 'mordillo', 'pissarro',
    'huskey', 'huson',
    'regiment', 'regimen', 'unpartei', 'parteiisch', 'ministrant', 'oppositionell', 'topposition'
  ];

  // ------------------------------------------------------------ image terms
  // Words for which no photo is looked up at all: bathing and showering,
  // bare body parts and nudity-prone motifs.
  const IMAGE_EXACT = [
    'bad', 'baden', 'bäder', 'dusche', 'duschen', 'haut', 'körper', 'bauch', 'bäuche', 'nabel', 'po', 'gesäß',
    'hintern', 'brust', 'brüste', 'schenkel', 'oberschenkel', 'achsel', 'akt', 'sauna', 'massage', 'bikini',
    'badeanzug', 'unterwäsche', 'dessous', 'wanne'
  ];
  const IMAGE_PREFIX = ['rücken', 'dusch', 'schaumbad', 'badewann', 'brustwarz', 'nackt', 'badeanz', 'sonnenbad'];

  // ----------------------------------------------- picture metadata patterns
  // Matched case-insensitively against Wikipedia article categories, Wikimedia
  // Commons categories, file names and similar metadata (English and German).
  const META_PATTERNS = [
    // nudity and sex
    '\\bnud(e|es|ity|ist|ism)\\b', '\\bnaked', '\\btopless', '\\bnaturis', '\\bnackt', '\\bnacktheit', '\\bfkk\\b',
    '\\bakt(foto|kunst|zeichnung|studie|modell|gemälde)', '\\bsex(ual|uell|y|ualit|shop|film|ismus)',
    '\\berotic', '\\berotik', '\\berotisch', '\\bporn', '\\bgenital', '\\bpenis', '\\bvagin', '\\bvulva',
    '\\bclitor', '\\btestic', '\\bsemen\\b', '\\bsperms?\\b', '\\bspermatozo', '\\bbreasts?\\b', '\\bnipple', '\\bbusen', '\\bbrüste',
    '\\bbrustwarze', '\\bbuttock', '\\bunderwear', '\\blingerie', '\\bbikini', '\\bswimwear', '\\bswimsuit',
    '\\bunterwäsche', '\\bdessous', '\\bprostitut', '\\bbrothel', '\\bbordell', '\\bfetish', '\\bfetisch',
    '\\bbdsm', '\\bbondage', '\\bstrip(per|tease)', '\\bcondom', '\\bkondom', '\\bmasturb', '\\bpubic',
    '\\bscrotum', '\\bintimat',
    // bathing, showering, bare body
    '\\bbubble bath', '\\bpeople (in|taking) (a )?(bath|shower|sauna)', '\\b(women|men|girls|boys) in (a )?bath',
    '\\bbathing\\b', '\\bbathtub', '\\bshowering\\b', '\\bdusch(e|ender|en)\\b', '\\bbadewanne', '\\bbadende',
    '\\bhuman (back|backs|torso|skin)\\b', '\\b(male|female) (torsos?|backs?)\\b',
    '\\bsauna\\b', '\\bsunbathing', '\\bsonnenbad',
    // violence, death
    '\\bcorpse', '\\bcadaver', '\\bdead (body|bodies|people|person|animal)', '\\bdeaths? (by|from|in|during|caused)\\b',
    '\\bdeath (penalty|camp|march|mask)', '\\bmurder', '\\bkilling',
    '\\bexecution', '\\btorture', '\\bmassacre', '\\bgenocide', '\\bwar (crime|victim|casualt|dead)', '\\batrocit',
    '\\bgore\\b', '\\bviolen', '\\bwounds?\\b', '\\binjur', '\\bgunshot', '\\bblood', '\\bdecapitat', '\\bbehead',
    '\\blynch', '\\bterror', '\\bsuicide', '\\bself-harm', '\\bautopsy', '\\bburn victims', '\\bhuman remains',
    '\\bleiche', '\\btote\\b', '\\bermordet', '\\bmord\\b', '\\bhinrichtung', '\\bfolter', '\\bmassaker',
    '\\bvölkermord', '\\bkriegsverbrechen', '\\bgewalt', '\\bverletzung', '\\bwunden?\\b', '\\bwund(heilung|versorgung|brand|infektion|rand)', '\\bschusswunde',
    '\\bautopsie', '\\bobduktion', '\\bsuizid', '\\bselbstmord', '\\bblut(ig|ung|bad)\\b',
    // medical and disgusting
    '\\bsurger(y|ies)\\b', '\\bsurgical', '\\bdermatolog', '\\bskin (disease|condition|lesion|infection|cancer)',
    '\\brash\\b', '\\bulcer', '\\babscess', '\\bboils?\\b', '\\bpus\\b', '\\bgangren', '\\bnecro', '\\bleprosy',
    '\\bparasit', '\\bvomit', '\\bfec(es|al)\\b', '\\bfaec', '\\bexcrement', '\\burinat', '\\bdiarrh', '\\bmaggot',
    '\\bdissect', '\\bforensic', '\\bamputat', '\\bhemorrhoid', '\\bsyphilis', '\\bgonorrh', '\\btumou?r',
    '\\bchirurg', '\\boperation \\(medizin', '\\bhautkrankheit', '\\bgeschwür', '\\babszess', '\\beiter\\b',
    '\\berbrechen', '\\bdurchfall', '\\bobduktion', '\\bamputation', '\\bhämorrhoid', '\\btumor',
    // politics and politicians
    '\\bpoliticians?\\b', '\\bpolitics\\b', '\\bpolitical\\b', '\\bpolitiker', '\\bpolitik\\b', '\\bpolitisch',
    '\\bchancellors?\\b', '\\bbundeskanzler', '\\bkanzler', '\\bministers?\\b', '\\bminister',
    '\\bpresidents? of\\b', '\\bpräsident', '\\bmembers? of (the )?(german |european )?(bundestag|parliament|landtag|reichstag)',
    '\\bbundestag', '\\blandtag', '\\belections?\\b', '\\bwahl(en|kampf|plakat|kreis|ergebnis)',
    '\\bregierung', '\\bpolitical part', '\\bpartei', '\\bcdu\\b', '\\bspd\\b',
    '\\bfdp\\b', '\\bafd\\b', '\\bcsu\\b', '\\bheads? of (state|government)'
  ];

  // Commons and Wikipedia categories about provenance, licence or upkeep say
  // nothing about what a picture shows ("PD Old auto: no death date" ...).
  const ADMIN_CATEGORY = new RegExp('^(pd|cc|cc0|gfdl|license|licence|files?|media|self-published|uploaded|items|pages|' +
    'valued|quality|featured|picture of the day|images? (from|by|with|taken)|photographs? (by|taken)|' +
    'pictures? (by|taken)|flickr|attribution|copyright|public domain|template|user:|wikipedia|wikimedia|commons|' +
    'creative commons|lizenz|datei|bild|fotos? (von|by))\\b', 'i');

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function compileStems(stems) {
    return new RegExp(stems.map(function (s) {
      return s.charAt(0) === '^' ? '^' + escapeRegExp(s.slice(1)) : escapeRegExp(s);
    }).join('|'));
  }

  const stemRe = compileStems(STEMS);
  const exceptionRe = new RegExp(EXCEPTIONS.map(escapeRegExp).join('|'), 'g');
  const exactSet = new Set(EXACT);
  const imageExactSet = new Set(IMAGE_EXACT);
  const metaRe = new RegExp('(' + META_PATTERNS.join('|') + ')', 'i');

  function normalize(text) {
    return String(text == null ? '' : text).toLowerCase().replace(/ß/g, 'ss');
  }

  // Is this single word (or compound) blocked?
  function isBlockedWord(word) {
    let w = normalize(word);
    if (!w) return false;
    if (exactSet.has(w)) return true;
    w = w.replace(exceptionRe, '#');
    return stemRe.test(w);
  }

  // Free text such as a search query or an image term.
  function isBlockedText(text) {
    const tokens = normalize(text).split(/[^a-zäöüß0-9]+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      if (isBlockedWord(tokens[i])) return true;
    }
    return false;
  }

  // [[a, c], [a2, c2]]: both words and each of the four parts must be clean.
  function isBlockedPair(parts) {
    if (!Array.isArray(parts)) return true;
    for (let k = 0; k < parts.length; k++) {
      const pair = parts[k] || [];
      if (isBlockedWord(String(pair[0] || '') + String(pair[1] || ''))) return true;
      for (let j = 0; j < pair.length; j++) {
        if (isBlockedWord(pair[j])) return true;
      }
    }
    return false;
  }

  // No picture at all for this term.
  function isSensitiveImageTerm(term) {
    const t = normalize(term).trim();
    if (!t) return false;
    if (isBlockedText(t)) return true;
    const tokens = t.split(/[^a-zäöüß0-9]+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (imageExactSet.has(tok)) return true;
      for (let j = 0; j < IMAGE_PREFIX.length; j++) {
        if (tok.indexOf(IMAGE_PREFIX[j]) === 0) return true;
      }
    }
    return false;
  }

  // Do categories, file names or tags point to a sensitive picture?
  function isSensitiveMeta(list) {
    const items = Array.isArray(list) ? list : [list];
    for (let i = 0; i < items.length; i++) {
      const raw = String(items[i] == null ? '' : items[i]);
      const isCategory = /^(category|kategorie):/i.test(raw);
      const text = raw.replace(/^(category|kategorie):/i, '').replace(/_/g, ' ');
      if (!text || (isCategory && ADMIN_CATEGORY.test(text))) continue;
      if (metaRe.test(text)) return true;
    }
    return false;
  }

  return {
    STEMS: STEMS,
    EXACT: EXACT,
    EXCEPTIONS: EXCEPTIONS,
    IMAGE_EXACT: IMAGE_EXACT,
    IMAGE_PREFIX: IMAGE_PREFIX,
    META_PATTERNS: META_PATTERNS,
    isBlockedWord: isBlockedWord,
    isBlockedText: isBlockedText,
    isBlockedPair: isBlockedPair,
    isSensitiveImageTerm: isSensitiveImageTerm,
    isSensitiveMeta: isSensitiveMeta
  };
});
