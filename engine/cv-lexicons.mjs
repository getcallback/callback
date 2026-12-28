/**
 * The words of other languages for the two checks of a CV, verify-cv-facts.mjs and verify-ats.mjs. Without them a German CV passes
 * with none of its numbers checked. The tables go by meaning and then by language, because cv.md can be in English and the
 * CV in German: "15 Jahren" and "15 years" are both `years`.
 */

/** `ua` is Ukrainian here. In a web page it is `uk`. */
export const SUPPORTED_LANGUAGES = [
  'en', 'ar', 'da', 'de', 'es', 'fr', 'hi', 'id', 'it', 'ja',
  'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'ua', 'zh', 'zh-TW',
];

// Parts of words, so that joined and inflected headings match ("erfahrung" in "Berufserfahrung & Projekte"). Latin letters stand
// without accents, because the headings go through asciiFold() first. It leaves nothing of other scripts, so those are
// compared as they are written.
/** @type {Record<string, Record<string, string[]>>} */
const SECTION_HEADINGS = {
  experience: {
    en: ['experience', 'work history', 'employment', 'career'],
    ar: ['خبر', 'العمل', 'المهني'],
    da: ['erfaring', 'ansaettelse', 'erhvervserfaring', 'karriereforlob'],
    de: ['erfahrung', 'berufserfahrung', 'arbeitserfahrung', 'werdegang', 'berufspraxis', 'taetigkeit', 'beschaeftigung'],
    es: ['experiencia', 'trayectoria', 'laboral'],
    fr: ['experience', 'parcours', 'emplois'],
    hi: ['अनुभव', 'करियर'],
    id: ['pengalaman', 'riwayat pekerjaan', 'riwayat karier'],
    it: ['esperienz', 'carriera', 'percorso professionale'],
    ja: ['職務経歴', '職歴', '業務経験', '実務経験'],
    ko: ['경력', '업무 경험', '근무'],
    nb: ['erfaring', 'arbeidserfaring', 'yrkeserfaring'],
    nl: ['ervaring', 'loopbaan', 'werkervaring'],
    pl: ['doswiadczen', 'zatrudnien', 'przebieg pracy', 'przebieg kariery'],
    pt: ['experienc', 'trajetoria'],
    ru: ['опыт', 'работы'],
    tr: ['deneyim', 'tecrube', 'is gecmisi'],
    ua: ['досвід', 'роботи'],
    vi: ['kinh nghiem', 'lich su nghe nghiep'],
    zh: ['工作经历', '工作经验', '职业经历', '从业经历'],
    'zh-TW': ['工作經歷', '工作經驗', '職涯經歷', '從業經歷'],
  },
  education: {
    en: ['education', 'academic', 'degrees'],
    ar: ['تعليم', 'مؤهل', 'دراس', 'الأكاديم'],
    da: ['uddannelse'],
    de: ['ausbildung', 'bildung', 'studium', 'akademisch'],
    es: ['educaci', 'formaci', 'estudios', 'academic'],
    fr: ['formation', 'etudes', 'diplome', 'scolarite'],
    hi: ['शिक्ष', 'शैक्ष'],
    id: ['pendidikan'],
    it: ['istruzione', 'formazione'],
    ja: ['学歴', '教育'],
    ko: ['학력', '교육'],
    nb: ['utdanning'],
    nl: ['opleiding', 'onderwijs'],
    pl: ['wyksztalcen', 'edukacj'],
    pt: ['educac', 'formac', 'academic'],
    ru: ['образование', 'обучение'],
    tr: ['egitim', 'ogrenim'],
    ua: ['освіта', 'навчання'],
    vi: ['hoc van'],
    zh: ['教育', '学历'],
    'zh-TW': ['教育', '學歷'],
  },
  skills: {
    en: ['skills', 'competenc', 'proficienc', 'expertise'],
    ar: ['مهار', 'كفاء', 'قدرات'],
    da: ['kompetenc', 'faerdighed', 'kvalifikation'],
    de: ['kenntnis', 'faehigkeit', 'fahigkeiten', 'kompetenz', 'qualifikation', 'skills'],
    es: ['habilidad', 'competencia', 'aptitud', 'conocimiento'],
    fr: ['competence', 'savoir-faire', 'aptitudes'],
    hi: ['कौशल', 'दक्षत', 'योग्यत'],
    id: ['keahlian', 'keterampilan', 'kemampuan', 'kompetensi'],
    it: ['competenz', 'capacita', 'conoscenz'],
    ja: ['スキル', '技能', '能力', '得意分野'],
    ko: ['기술', '역량', '스킬', '보유'],
    nb: ['kompetanse', 'kjernekompetanse', 'ferdigheter'],
    nl: ['vaardighed', 'competenties', 'kennis'],
    pl: ['umiejetnos', 'kompetencj', 'kwalifikacj'],
    pt: ['competenc', 'habilidade', 'conhecimento'],
    ru: ['навык', 'компетенц', 'умения'],
    tr: ['yetenek', 'beceri', 'yetkinlik'],
    ua: ['навич', 'компетенц', 'уміння'],
    vi: ['ky nang'],
    zh: ['技能', '专业技能', '能力', '专长'],
    'zh-TW': ['技能', '專業技能', '能力', '專長'],
  },
  // From here on a section only adds points when it is there.
  summary: {
    en: ['summary', 'profile', 'objective', 'about me'],
    ar: ['نبذة', 'الملف الشخصي', 'الهدف'],
    da: ['profil', 'resume', 'om mig'],
    de: ['profil', 'zusammenfassung', 'ueber mich', 'kurzvorstellung'],
    es: ['perfil', 'resumen', 'objetivo', 'sobre mi'],
    fr: ['profil', 'resume', 'a propos', 'objectif'],
    hi: ['प्रोफ', 'सारांश', 'परिचय'],
    id: ['profil', 'ringkasan', 'tentang saya'],
    it: ['profilo', 'sintesi', 'obiettivo', 'chi sono'],
    ja: ['概要', '要約', 'プロフィール', '自己'],
    ko: ['프로필', '요약', '자기소개', '소개'],
    nl: ['profiel', 'samenvatting', 'over mij'],
    pl: ['profil', 'podsumowanie', 'o mnie'],
    pt: ['perfil', 'resumo', 'objetivo', 'sobre mim'],
    ru: ['профил', 'о себе', 'резюме'],
    tr: ['profil', 'ozet', 'hakkimda'],
    ua: ['профіл', 'про себе', 'резюме'],
    zh: ['简介', '概述', '简历', '自我评价'],
    'zh-TW': ['簡介', '概述', '簡歷', '自我評價'],
  },
  projects: {
    en: ['projects', 'portfolio'],
    ar: ['مشاريع', 'مشروع'],
    da: ['projekt'],
    de: ['projekt'],
    es: ['proyecto'],
    fr: ['projet'],
    hi: ['परियोजना', 'प्रोजेक्ट'],
    id: ['proyek'],
    it: ['progetti'],
    ja: ['プロジェクト', '実績'],
    ko: ['프로젝트'],
    nl: ['project'],
    pl: ['projekt'],
    pt: ['projeto'],
    ru: ['проект'],
    tr: ['proje'],
    ua: ['проєкт', 'проект'],
    zh: ['项目'],
    'zh-TW': ['專案', '項目'],
  },
  certifications: {
    en: ['certificat', 'licenses', 'licences', 'accreditation'],
    ar: ['شهاد', 'اعتماد'],
    da: ['certifi'],
    de: ['zertifi', 'bescheinigung', 'lizenz'],
    es: ['certifica', 'licencia'],
    fr: ['certificat', 'habilitation'],
    hi: ['प्रमाण'],
    id: ['sertifik'],
    it: ['certifica', 'abilitazion'],
    ja: ['資格', '認定', '免許'],
    ko: ['자격', '인증'],
    nl: ['certifi', 'diploma'],
    pl: ['certyfikat', 'uprawnien'],
    pt: ['certifica', 'licenc'],
    ru: ['сертификат', 'аттестат'],
    tr: ['sertifika', 'belge'],
    ua: ['сертифікат', 'атестат'],
    zh: ['证书', '认证', '资质'],
    'zh-TW': ['證書', '認證', '資格證'],
  },
};

export const HEADING_LANGUAGES = [
  ...new Set(Object.values(SECTION_HEADINGS).flatMap((byLang) => Object.keys(byLang))),
];

/**
 * 名 and 人 count people, but not when one of these characters follows.
 *
 * @type {Record<string, string>}
 */
export const CJK_COUNTER_EXCLUSIONS = {
  // 名前 (name), 名字 (name), 名誉 (honor), 名義/名义 (title/name), 名称/名稱 (designation), 名単/名单 (list), 名人 (celebrity), 名物 (specialty), 名所 (famous place)
  名: '前字誉義义称稱単单人物所',
  // 人気/人气 (popularity), 人民 (citizens), 人工 (artificial), 人才/人材 (talent), 人生 (life), 人事 (HR), 人物 (figure), 人格 (character), 人間/人间 (human), 人類/人类 (humanity), 人口 (population)
  人: '気气民工才材生事物格間间類类口',
};

// Whole words with every ending, because the message to the person quotes the word. Each key must be an English noun that
// METRIC_NOUNS in verify-cv-facts.mjs has, or a true CV fails with nothing to compare it to.
// 月 and 日 alone are not here: "2024年3月" is March 2024 and not three months. verify-cv-facts.mjs tells a year from a number of years.
/** @type {Record<string, Record<string, string[]>>} */
export const METRIC_NOUN_FORMS = {
  years: {
    ar: ['سنة', 'سنوات', 'سنه', 'عام', 'أعوام', 'عاما'],
    da: ['år', 'aar'],
    de: ['jahre', 'jahren', 'jahr'],
    es: ['años', 'anos', 'año'],
    fr: ['ans', 'années', 'annees'],
    hi: ['साल', 'वर्ष', 'वर्षों', 'बरस'],
    id: ['tahun'],
    it: ['anni', 'anno'],
    ja: ['年間', '年'],
    ko: ['년간', '년'],
    nl: ['jaar', 'jaren'],
    pl: ['lat', 'lata', 'roku', 'rok'],
    pt: ['anos', 'ano'],
    ru: ['лет', 'года', 'год', 'годов'],
    tr: ['yıl', 'yil', 'yıllık', 'yillik', 'senelik', 'sene'],
    ua: ['років', 'роки', 'рік', 'роках'],
    zh: ['年'],
    'zh-TW': ['年'],
  },
  months: {
    ar: ['شهر', 'أشهر', 'شهرا', 'شهور'],
    da: ['måneder', 'maaneder'],
    de: ['monate', 'monaten', 'monat'],
    es: ['meses', 'mes'],
    fr: ['mois'],
    hi: ['महीने', 'महीनों', 'माह'],
    id: ['bulan'],
    it: ['mesi', 'mese'],
    ja: ['ヶ月', 'カ月', 'か月', 'ケ月', '箇月'],
    ko: ['개월'],
    nl: ['maanden', 'maand'],
    pl: ['miesięcy', 'miesiecy', 'miesiące', 'miesiace'],
    pt: ['meses', 'mês', 'mes'],
    ru: ['месяцев', 'месяца', 'месяц'],
    tr: ['ay', 'aylık', 'aylik'],
    ua: ['місяців', 'місяці', 'місяць'],
    zh: ['个月', '個月'],
    'zh-TW': ['個月'],
  },
  weeks: {
    ar: ['أسبوع', 'أسابيع', 'اسبوع'],
    da: ['uger', 'uge'],
    de: ['wochen', 'woche'],
    es: ['semanas', 'semana'],
    fr: ['semaines', 'semaine'],
    hi: ['सप्ताह', 'हफ्ते'],
    id: ['minggu', 'pekan'],
    it: ['settimane', 'settimana'],
    nl: ['weken', 'week'],
    pl: ['tygodni', 'tygodnie'],
    pt: ['semanas', 'semana'],
    ru: ['недель', 'недели'],
    tr: ['hafta', 'haftalık', 'haftalik'],
    ua: ['тижнів', 'тижні'],
  },
  hours: {
    ar: ['ساعة', 'ساعات'],
    da: ['timer'],
    de: ['stunden', 'stunde'],
    es: ['horas', 'hora'],
    fr: ['heures', 'heure'],
    hi: ['घंटे', 'घंटों'],
    // Not the Italian "ore": "4 ore samples" is English.
    ja: ['時間'],
    ko: ['시간'],
    nl: ['uren', 'uur'],
    pl: ['godzin', 'godziny'],
    pt: ['horas', 'hora'],
    ru: ['часов', 'часа'],
    tr: ['saat', 'saatlik'],
    ua: ['годин', 'години'],
    zh: ['小时'],
    'zh-TW': ['小時'],
  },
  employees: {
    ar: ['موظف', 'موظفا', 'موظفين', 'موظفون'],
    da: ['ansatte', 'medarbejdere'],
    de: ['mitarbeiter', 'mitarbeitern', 'mitarbeiterinnen', 'mitarbeitende', 'mitarbeitenden',
      'teammitglieder', 'teammitgliedern', 'beschäftigte', 'beschäftigten', 'angestellte', 'angestellten'],
    es: ['empleados', 'empleadas', 'trabajadores'],
    fr: ['employés', 'employes', 'employées', 'salariés', 'salaries', 'salariées', 'collaborateurs', 'collaboratrices'],
    hi: ['कर्मचारी', 'कर्मचारियों'],
    id: ['karyawan', 'pegawai'],
    it: ['dipendenti', 'impiegati'],
    ja: ['従業員', '社員'],
    ko: ['직원'],
    nl: ['werknemers', 'medewerkers'],
    pl: ['pracowników', 'pracownikow', 'pracownicy'],
    pt: ['funcionários', 'funcionarios', 'empregados'],
    ru: ['сотрудников', 'сотрудника', 'работников'],
    tr: ['çalışan', 'çalışanı', 'calisan', 'çalışanlı'],
    ua: ['співробітників', 'працівників'],
    zh: ['员工'],
    'zh-TW': ['員工'],
  },
  staff: {
    ar: ['طاقم', 'كادر'],
    da: ['personale'],
    de: ['belegschaft', 'stammpersonal'],
    es: ['plantilla'],
    fr: ['personnel', 'effectifs'],
    hi: ['स्टाफ'],
    id: ['staf'],
    it: ['personale'],
    ja: ['スタッフ', '要員'],
    ko: ['인력'],
    nl: ['personeel'],
    pl: ['personelu'],
    pt: ['pessoal'],
    ru: ['персонала'],
    tr: ['personel', 'personeli'],
    ua: ['персоналу'],
    zh: ['人员'],
    'zh-TW': ['人員'],
  },
  people: {
    ar: ['شخص', 'أشخاص', 'شخصا', 'فرد', 'أفراد'],
    da: ['personer'],
    de: ['personen', 'leute', 'leuten', 'köpfe'],
    es: ['personas'],
    fr: ['personnes'],
    hi: ['लोग', 'लोगों', 'व्यक्ति'],
    id: ['orang'],
    it: ['persone'],
    ja: ['名', '人'],
    ko: ['명'],
    nl: ['personen', 'mensen'],
    pl: ['osób', 'osoby', 'osob'],
    pt: ['pessoas'],
    ru: ['человек', 'людей'],
    tr: ['kişi', 'kisi', 'kişilik', 'kisilik'],
    ua: ['осіб', 'людей'],
    zh: ['名', '人'],
    'zh-TW': ['名', '人'],
  },
  engineers: {
    ar: ['مهندس', 'مهندسين', 'مهندسا'],
    da: ['ingeniører', 'ingeniorer'],
    de: ['ingenieure', 'ingenieuren', 'ingenieurinnen', 'ingenieur', 'entwickler', 'entwicklern', 'entwicklerinnen'],
    es: ['ingenieros', 'ingenieras'],
    fr: ['ingénieurs', 'ingenieurs', 'ingénieures', 'développeurs', 'développeuses'],
    hi: ['इंजीनियर'],
    id: ['insinyur'],
    it: ['ingegneri'],
    ja: ['エンジニア', '技術者'],
    ko: ['엔지니어'],
    nl: ['ingenieurs'],
    pl: ['inżynierów', 'inzynierow'],
    pt: ['engenheiros'],
    ru: ['инженеров', 'инженера'],
    tr: ['mühendis', 'muhendis', 'mühendisi'],
    ua: ['інженерів'],
    zh: ['工程师'],
    'zh-TW': ['工程師'],
  },
  developers: {
    ar: ['مطور', 'مطورين', 'مطورا'],
    da: ['udviklere'],
    es: ['desarrolladores', 'programadores'],
    fr: ['developpeurs'],
    hi: ['डेवलपर'],
    id: ['pengembang'],
    it: ['sviluppatori'],
    ja: ['開発者', 'デベロッパー'],
    ko: ['개발자'],
    nl: ['ontwikkelaars'],
    pl: ['programistów', 'programistow', 'deweloperów'],
    pt: ['desenvolvedores'],
    ru: ['разработчиков', 'разработчика'],
    tr: ['geliştirici', 'gelistirici', 'yazılımcı'],
    ua: ['розробників'],
    zh: ['开发者', '开发人员'],
    'zh-TW': ['開發者', '開發人員'],
  },
  managers: {
    ar: ['مدير', 'مديرين', 'مديرا'],
    da: ['ledere', 'chefer'],
    de: ['manager', 'managern', 'führungskräfte', 'führungskräften'],
    es: ['gerentes', 'responsables'],
    fr: ['managers', 'responsables'],
    hi: ['प्रबंधक'],
    id: ['manajer'],
    it: ['manager', 'responsabili'],
    ja: ['マネージャー', '管理職'],
    ko: ['관리자', '매니저'],
    nl: ['managers', 'leidinggevenden'],
    pl: ['menedżerów', 'menedzerow', 'kierowników'],
    pt: ['gestores', 'gerentes'],
    ru: ['менеджеров', 'руководителей'],
    tr: ['yönetici', 'yonetici', 'yöneticiyi', 'müdür'],
    ua: ['менеджерів', 'керівників'],
    zh: ['经理', '管理者'],
    'zh-TW': ['經理', '管理者'],
  },
  directors: {
    de: ['direktoren', 'direktor'],
    es: ['directores', 'directoras'],
    fr: ['directeurs', 'directrices'],
    it: ['direttori'],
    nl: ['directeuren'],
    pl: ['dyrektorów'],
    pt: ['diretores'],
    ru: ['директоров'],
    tr: ['direktör', 'direktor'],
    ua: ['директорів'],
  },
  teams: {
    ar: ['فريق', 'فرق'],
    da: ['teams'],
    de: ['teams', 'team'],
    es: ['equipos', 'equipo'],
    fr: ['équipes', 'equipes', 'équipe'],
    hi: ['टीम', 'टीमों'],
    id: ['tim'],
    it: ['team', 'squadre'],
    ja: ['チーム'],
    ko: ['팀'],
    nl: ['teams'],
    pl: ['zespołów', 'zespolow', 'zespoły'],
    pt: ['equipes', 'equipas'],
    ru: ['команд', 'команды'],
    tr: ['ekip', 'ekibi', 'takım', 'takim'],
    ua: ['команд', 'команди'],
    zh: ['团队'],
    'zh-TW': ['團隊'],
  },
  customers: {
    ar: ['عميل', 'عميلا', 'عملاء', 'زبون', 'زبائن'],
    da: ['kunder'],
    de: ['kunden', 'kunde'],
    es: ['clientes'],
    fr: ['clients'],
    hi: ['ग्राहक', 'ग्राहकों'],
    id: ['pelanggan'],
    it: ['clienti'],
    ja: ['顧客'],
    ko: ['고객'],
    nl: ['klanten'],
    pl: ['klientów', 'klientow', 'klienci'],
    pt: ['clientes'],
    ru: ['клиентов', 'клиента'],
    tr: ['müşteri', 'musteri', 'müşteriyi'],
    ua: ['клієнтів'],
    zh: ['客户'],
    'zh-TW': ['客戶'],
  },
  users: {
    ar: ['مستخدم', 'مستخدمين', 'مستخدما'],
    da: ['brugere'],
    de: ['nutzer', 'nutzern', 'benutzer', 'benutzern', 'anwender'],
    es: ['usuarios', 'usuarias'],
    fr: ['utilisateurs', 'utilisatrices'],
    hi: ['उपयोगकर्ता'],
    id: ['pengguna'],
    it: ['utenti'],
    ja: ['ユーザー', '利用者'],
    ko: ['사용자'],
    nl: ['gebruikers'],
    pl: ['użytkowników', 'uzytkownikow'],
    pt: ['usuários', 'usuarios', 'utilizadores'],
    ru: ['пользователей', 'пользователя'],
    tr: ['kullanıcı', 'kullanici', 'kullanıcıyı'],
    ua: ['користувачів'],
    zh: ['用户'],
    'zh-TW': ['用戶', '使用者'],
  },
  students: {
    ar: ['طالب', 'طلاب', 'طالبا'],
    da: ['studerende', 'elever'],
    de: ['studierende', 'studierenden', 'studenten', 'schüler', 'schülern', 'teilnehmende'],
    es: ['estudiantes', 'alumnos'],
    fr: ['étudiants', 'etudiants', 'étudiantes', 'élèves', 'eleves'],
    hi: ['छात्र', 'छात्रों', 'विद्यार्थी'],
    id: ['siswa', 'mahasiswa', 'peserta'],
    it: ['studenti', 'allievi'],
    ja: ['受講者', '学生'],
    ko: ['학생', '수강생'],
    nl: ['studenten', 'leerlingen'],
    pl: ['studentów', 'studentow', 'uczniów'],
    pt: ['estudantes', 'alunos'],
    ru: ['студентов', 'учеников'],
    tr: ['öğrenci', 'ogrenci', 'öğrenciyi', 'katılımcı'],
    ua: ['студентів', 'учнів'],
    zh: ['学员', '学生'],
    'zh-TW': ['學員', '學生'],
  },
  patients: {
    ar: ['مريض', 'مرضى'],
    da: ['patienter'],
    de: ['patienten', 'patientinnen'],
    es: ['pacientes'],
    fr: ['patients', 'patientes'],
    hi: ['मरीज', 'रोगी'],
    id: ['pasien'],
    it: ['pazienti'],
    ja: ['患者'],
    ko: ['환자'],
    nl: ['patiënten', 'patienten'],
    pl: ['pacjentów', 'pacjentow'],
    pt: ['pacientes', 'doentes'],
    ru: ['пациентов'],
    tr: ['hastayı', 'hastaya'],
    ua: ['пацієнтів'],
    zh: ['患者', '病人'],
    'zh-TW': ['患者', '病人'],
  },
  projects: {
    ar: ['مشروع', 'مشاريع', 'مشروعا'],
    da: ['projekter'],
    de: ['projekte', 'projekten', 'projekt'],
    es: ['proyectos'],
    fr: ['projets'],
    hi: ['परियोजनाओं', 'प्रोजेक्ट'],
    id: ['proyek'],
    it: ['progetti'],
    ja: ['プロジェクト', '案件'],
    ko: ['프로젝트'],
    nl: ['projecten'],
    pl: ['projektów', 'projektow', 'projekty'],
    pt: ['projetos', 'projectos'],
    ru: ['проектов', 'проекта'],
    tr: ['proje', 'projeyi'],
    ua: ['проєктів', 'проектів'],
    zh: ['项目'],
    'zh-TW': ['專案', '項目'],
  },
  companies: {
    ar: ['شركة', 'شركات'],
    da: ['virksomheder'],
    de: ['unternehmen', 'firmen'],
    es: ['empresas', 'compañías', 'companias'],
    fr: ['entreprises', 'sociétés', 'societes'],
    hi: ['कंपनियों', 'कंपनी'],
    id: ['perusahaan'],
    it: ['aziende', 'società'],
    ja: ['企業', '会社'],
    ko: ['기업', '회사'],
    nl: ['bedrijven', 'ondernemingen'],
    pl: ['firm', 'przedsiębiorstw'],
    pt: ['empresas'],
    ru: ['компаний', 'компании'],
    tr: ['şirket', 'sirket', 'şirketi', 'firma'],
    ua: ['компаній'],
    zh: ['公司', '企业'],
    'zh-TW': ['公司', '企業'],
  },
  countries: {
    ar: ['دولة', 'دول', 'بلد', 'بلدان'],
    da: ['lande'],
    de: ['länder', 'laendern', 'ländern'],
    es: ['países', 'paises'],
    fr: ['pays'],
    hi: ['देशों', 'देश'],
    id: ['negara'],
    it: ['paesi'],
    ja: ['カ国', 'ヶ国', '国'],
    ko: ['개국', '국가'],
    nl: ['landen'],
    pl: ['krajów', 'krajow', 'kraje'],
    pt: ['países', 'paises'],
    ru: ['стран', 'страны'],
    tr: ['ülke', 'ulke', 'ülkede'],
    ua: ['країн'],
    zh: ['个国家', '国家'],
    'zh-TW': ['個國家', '國家'],
  },
  partners: {
    ar: ['شريك', 'شركاء'],
    da: ['partnere'],
    de: ['partner', 'partnern'],
    es: ['socios', 'partners'],
    fr: ['partenaires'],
    hi: ['भागीदार'],
    id: ['mitra'],
    it: ['partner'],
    ja: ['パートナー'],
    ko: ['파트너'],
    nl: ['partners'],
    pl: ['partnerów', 'partnerow'],
    pt: ['parceiros'],
    ru: ['партнёров', 'партнеров'],
    tr: ['iş ortağı', 'ortak', 'partner'],
    ua: ['партнерів'],
    zh: ['合作伙伴'],
    'zh-TW': ['合作夥伴'],
  },
  sites: {
    ar: ['موقع', 'مواقع'],
    da: ['lokationer'],
    es: ['sedes', 'centros'],
    fr: ['sites', 'chantiers'],
    hi: ['स्थलों'],
    id: ['lokasi', 'situs'],
    it: ['sedi', 'siti'],
    ja: ['拠点'],
    ko: ['거점', '사업장'],
    nl: ['locaties', 'vestigingen'],
    pl: ['lokalizacji', 'oddziałów'],
    pt: ['unidades', 'sedes'],
    ru: ['площадок'],
    tr: ['tesis', 'tesiste', 'saha'],
    ua: ['майданчиків'],
    zh: ['站点', '基地'],
    'zh-TW': ['站點', '據點'],
  },
  locations: {
    da: ['steder'],
    de: ['orte', 'niederlassungen', 'standorte', 'standorten', 'standort'],
    es: ['ubicaciones'],
    fr: ['implantations', 'agences', 'magasins'],
    it: ['località'],
    nl: ['plaatsen'],
    pl: ['miejsc'],
    pt: ['localidades'],
    ru: ['локаций'],
    tr: ['konum', 'lokasyon'],
    ua: ['локацій'],
  },
  facilities: {
    ar: ['منشأة', 'منشآت', 'مرافق'],
    da: ['faciliteter', 'anlaeg'],
    de: ['anlagen', 'werke', 'einrichtungen', 'büros'],
    es: ['instalaciones', 'plantas'],
    fr: ['installations', 'bureaux'],
    hi: ['सुविधाओं'],
    id: ['fasilitas', 'pabrik'],
    it: ['impianti', 'stabilimenti'],
    ja: ['施設', '工場'],
    ko: ['시설', '공장'],
    nl: ['faciliteiten', 'fabrieken'],
    pl: ['zakładów', 'obiektów'],
    pt: ['instalações', 'instalacoes', 'fábricas'],
    ru: ['объектов', 'заводов'],
    tr: ['tesisi', 'fabrika'],
    ua: ['об’єктів', 'заводів'],
    zh: ['设施', '工厂'],
    'zh-TW': ['設施', '工廠'],
  },
  courses: {
    ar: ['دورة', 'دورات'],
    da: ['kurser'],
    de: ['kurse', 'kursen', 'lehrgänge', 'schulungen'],
    es: ['cursos'],
    fr: ['cours', 'formations'],
    hi: ['पाठ्यक्रम', 'कोर्स'],
    id: ['kursus', 'pelatihan'],
    it: ['corsi'],
    ja: ['講座', 'コース'],
    ko: ['과정', '강의'],
    nl: ['cursussen', 'trainingen'],
    pl: ['kursów', 'szkoleń'],
    pt: ['cursos'],
    ru: ['курсов'],
    tr: ['kurs', 'eğitim', 'egitim'],
    ua: ['курсів'],
    zh: ['课程'],
    'zh-TW': ['課程'],
  },
  services: {
    ar: ['خدمة', 'خدمات'],
    da: ['services'],
    de: ['dienste', 'services'],
    es: ['servicios'],
    fr: ['services'],
    hi: ['सेवाओं'],
    id: ['layanan'],
    it: ['servizi'],
    ja: ['サービス'],
    ko: ['서비스'],
    nl: ['diensten'],
    pl: ['usług', 'serwisów'],
    pt: ['serviços', 'servicos'],
    ru: ['сервисов', 'услуг'],
    tr: ['servis', 'hizmet'],
    ua: ['сервісів', 'послуг'],
    zh: ['服务'],
    'zh-TW': ['服務'],
  },
  tickets: {
    da: ['sager'],
    de: ['tickets', 'vorgänge'],
    es: ['tickets', 'incidencias'],
    fr: ['tickets'],
    id: ['tiket'],
    it: ['ticket'],
    ja: ['チケット', '問い合わせ'],
    ko: ['티켓'],
    nl: ['tickets'],
    pl: ['zgłoszeń'],
    pt: ['chamados', 'tickets'],
    ru: ['заявок', 'тикетов'],
    tr: ['talep', 'kayıt'],
    ua: ['звернень'],
    zh: ['工单'],
    'zh-TW': ['工單'],
  },
  consultants: {
    de: ['berater', 'beratern', 'beraterinnen'],
  },
  candidates: {
    de: ['bewerber', 'bewerbern', 'kandidaten'],
    fr: ['candidats'],
  },
  applications: {
    de: ['bewerbungen'],
  },
  trainees: {
    de: ['azubis'],
  },
  schools: {
    de: ['schulen'],
    fr: ['écoles'],
  },
  buildings: {
    de: ['bürogebäude'],
    fr: ['bâtiments'],
  },
  certifications: {
    de: ['zertifikate', 'zertifikaten'],
  },
  posts: {
    de: ['blogbeiträge', 'blogbeiträgen', 'beiträge', 'beiträgen'],
  },
  tools: {
    de: ['werkzeuge', 'werkzeugen'],
    fr: ['outils'],
  },
  technicians: {
    fr: ['techniciens', 'techniciennes'],
  },
  operators: {
    fr: ['opérateurs', 'opératrices'],
  },
  interns: {
    fr: ['stagiaires'],
  },
  apprentices: {
    fr: ['apprentis', 'alternants'],
  },
  instructors: {
    fr: ['formateurs'],
  },
  teachers: {
    fr: ['enseignants'],
  },
  researchers: {
    fr: ['chercheurs'],
  },
  volunteers: {
    fr: ['bénévoles'],
  },
  vendors: {
    fr: ['fournisseurs'],
  },
  contractors: {
    fr: ['prestataires', 'sous-traitants'],
  },
  servers: {
    fr: ['serveurs'],
  },
  reports: {
    fr: ['rapports'],
  },
  deployments: {
    fr: ['déploiements'],
  },
  hires: {
    fr: ['recrutements'],
  },
  learners: {
    fr: ['apprenants'],
  },
  plants: {
    fr: ['usines'],
  },
};

/** In these scripts no word boundary can be asked for: in "45名の社員" a letter follows the noun. */
const UNSPACED_SCRIPT_RE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;

/**
 * @param {string} form
 * @returns {boolean}
 */
export function isUnspacedScript(form) {
  return UNSPACED_SCRIPT_RE.test(form);
}

/**
 * Every form with its English noun, the longest first, so that a pattern built from it takes "年間" before "年".
 *
 * @returns {Map<string, string>}
 */
export function metricNounIndex() {
  /** @type {Array<[string, string]>} */
  const pairs = [];
  for (const [canonical, byLang] of Object.entries(METRIC_NOUN_FORMS)) {
    for (const forms of Object.values(byLang)) {
      for (const form of forms) pairs.push([form.toLowerCase(), canonical]);
    }
  }
  // A form that two languages share ("teams") means the same in both, so the first one is enough.
  pairs.sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]));
  const index = new Map();
  for (const [form, canonical] of pairs) if (!index.has(form)) index.set(form, canonical);
  return index;
}

/**
 * "de-AT" becomes "de", and "zh-Hant" becomes "zh-TW".
 *
 * @param {string|null|undefined} tag
 * @returns {string|null} a supported code, or null when unrecognized
 */
function normalizeLanguageTag(tag) {
  if (typeof tag !== 'string') return null;
  const cleaned = tag.trim().replace(/_/g, '-');
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  const exact = SUPPORTED_LANGUAGES.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  if (/^zh\b/.test(lower) && /\b(hant|tw|hk|mo)\b/.test(lower)) return 'zh-TW';
  const primary = lower.split('-')[0];
  if (primary === 'uk') return 'ua';
  return SUPPORTED_LANGUAGES.find((code) => code.toLowerCase() === primary) ?? null;
}

const HTML_COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g;
const HTML_START_TAG_RE = /<html(?:\s((?:[^>"']|"[^"]*"|'[^']*')*))?\s*\/?>/i;
export const HTML_ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/**
 * The `lang` of the page as it is written, and not one that stands in an HTML comment or inside another attribute.
 *
 * @param {string} html
 * @returns {string|null}
 */
export function htmlLangAttribute(html) {
  const withoutComments = String(html ?? '').replace(HTML_COMMENT_RE, '');
  const tag = withoutComments.match(HTML_START_TAG_RE);
  const attrs = tag?.[1];
  if (!attrs) return null;
  HTML_ATTR_RE.lastIndex = 0;
  for (const attr of attrs.matchAll(HTML_ATTR_RE)) {
    if (attr[1].toLowerCase() === 'lang') {
      return attr[2] ?? attr[3] ?? attr[4] ?? null;
    }
  }
  return null;
}

/**
 * @param {string} html
 * @returns {string|null} One of SUPPORTED_LANGUAGES, or null.
 */
export function languageFromHtml(html) {
  const raw = htmlLangAttribute(html);
  return raw ? normalizeLanguageTag(raw) : null;
}

// These languages join words, so a part can stand in the middle of one.
const UNANCHORED_HEADING_LANGS = new Set(['ja', 'zh', 'zh-TW', 'ko', 'de', 'nl', 'da', 'nb']);

/**
 * @param {string} concept one of the SECTION_HEADINGS keys
 * @param {string[]} languages
 * @returns {RegExp[]}
 */
export function headingPatterns(concept, languages) {
  const table = SECTION_HEADINGS[concept] || {};
  const out = [];
  for (const lang of languages) {
    const prefix = UNANCHORED_HEADING_LANGS.has(lang)
      ? ''
      : lang === 'ar'
        ? '(?<![\\p{L}\\p{N}])(?:و?(?:ال)?)?'
        : '(?<![\\p{L}\\p{N}])';
    for (const stem of table[lang] || []) {
      out.push(new RegExp(`${prefix}${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu'));
    }
  }
  return out;
}
