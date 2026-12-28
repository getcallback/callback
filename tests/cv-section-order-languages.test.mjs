// The headings of a CV are read in every language it is written in: `cv.sections` in config/profile.yml moves its
// sections, and the PDF maker refuses an order that is not the one of cv.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCvSectionOrder, reorderCvSections, sectionKey } from '../engine/generate-pdf.mjs';

// What people call each section. The CVs below use the first name of each.
const LANGUAGES = {
  Arabic: {
    summary: ['ملخص', 'الملخص', 'نبذة عني', 'الملف الشخصي'],
    competencies: ['الكفاءات الأساسية'],
    experience: ['الخبرات المهنية', 'الخبرة العملية', 'التاريخ المهني'],
    projects: ['المشاريع'],
    education: ['التعليم', 'المؤهلات العلمية'],
    certifications: ['الشهادات'],
    awards: ['الجوائز'],
    skills: ['المهارات', 'مهارات', 'المهارات التقنية'],
    interests: ['الاهتمامات', 'الهوايات'],
  },
  Danish: {
    summary: ['Sammenfatning', 'Profil', 'Resumé', 'Resume', 'Om mig'],
    competencies: ['Kernekompetencer'],
    experience: ['Erhvervserfaring', 'Karriereforløb', 'Arbejdserfaring', 'Erfaring'],
    projects: ['Projekter'],
    education: ['Uddannelse'],
    certifications: ['Certificeringer', 'Certifikater'],
    awards: ['Priser', 'Udmærkelser'],
    skills: ['Kompetencer', 'Færdigheder', 'Tekniske færdigheder'],
    interests: ['Interesser', 'Fritidsinteresser'],
  },
  Dutch: {
    summary: ['Profiel', 'Persoonlijk profiel', 'Samenvatting', 'Over mij'],
    competencies: ['Competenties', 'Kerncompetenties'],
    experience: ['Werkervaring', 'Professionele ervaring', 'Ervaring', 'Loopbaan'],
    projects: ['Projecten', 'Geselecteerde projecten'],
    education: ['Opleiding', 'Opleidingen', 'Onderwijs'],
    certifications: ['Certificaten', 'Certificeringen'],
    awards: ['Prijzen', 'Onderscheidingen'],
    skills: ['Vaardigheden', 'Technische vaardigheden', 'Kennis en vaardigheden'],
    interests: ['Interesses', "Hobby's", 'Hobby’s'],
  },
  English: {
    summary: ['Professional Summary'],
    competencies: ['Core Competencies'],
    experience: ['Work Experience'],
    education: ['Education'],
    skills: ['Skills'],
  },
  French: {
    summary: ['Résumé', 'Résumé professionnel', 'Profil', 'Profil professionnel', 'À propos de moi'],
    competencies: ['Compétences', 'Compétences clés', 'Compétences principales'],
    experience: ['Expérience professionnelle', 'Expériences professionnelles', 'Expérience', 'Parcours professionnel'],
    projects: ['Projets', 'Projets sélectionnés', 'Projets personnels'],
    education: ['Formation', 'Formations', 'Éducation', 'Études', 'Diplômes'],
    certifications: ['Certifications', 'Certificats'],
    awards: ['Distinctions', 'Prix et distinctions'],
    skills: ['Compétences techniques', 'Connaissances techniques'],
    interests: ["Centres d'intérêt", 'Centres d’intérêt', 'Intérêts', 'Loisirs'],
  },
  German: {
    summary: ['Zusammenfassung', 'Profil', 'Kurzprofil', 'Berufliches Profil', 'Über mich'],
    competencies: ['Kompetenzen', 'Kernkompetenzen', 'Schlüsselkompetenzen'],
    experience: ['Berufserfahrung', 'Beruflicher Werdegang', 'Werdegang', 'Berufspraxis'],
    projects: ['Projekte', 'Ausgewählte Projekte', 'Projekterfahrung'],
    education: ['Ausbildung', 'Bildungsweg', 'Akademischer Werdegang', 'Studium'],
    certifications: ['Zertifikate', 'Zertifizierungen', 'Weiterbildung'],
    awards: ['Auszeichnungen'],
    skills: ['Kenntnisse', 'Fähigkeiten', 'Fachkenntnisse', 'Technische Kenntnisse', 'IT-Kenntnisse'],
    interests: ['Interessen', 'Hobbys'],
  },
  Hindi: {
    summary: ['सारांश', 'पेशेवर सारांश', 'प्रोफ़ाइल', 'प्रोफाइल'],
    competencies: ['मुख्य दक्षताएं', 'मुख्य दक्षताएँ'],
    experience: ['कार्य अनुभव', 'व्यावसायिक अनुभव', 'करियर इतिहास'],
    projects: ['परियोजनाएं', 'परियोजनाएँ'],
    education: ['शिक्षा', 'शैक्षिक योग्यता'],
    certifications: ['प्रमाणपत्र'],
    awards: ['पुरस्कार'],
    skills: ['कौशल', 'तकनीकी कौशल'],
    interests: ['रुचियां', 'रुचियाँ', 'शौक'],
  },
  Indonesian: {
    summary: ['Ringkasan', 'Ringkasan Profesional', 'Tentang Saya', 'Profil'],
    competencies: ['Kompetensi Inti', 'Kompetensi Utama'],
    experience: ['Pengalaman Kerja', 'Pengalaman', 'Riwayat Karier', 'Riwayat Pekerjaan'],
    projects: ['Proyek'],
    education: ['Pendidikan', 'Riwayat Pendidikan'],
    certifications: ['Sertifikasi', 'Sertifikat'],
    awards: ['Penghargaan'],
    skills: ['Keahlian', 'Kompetensi', 'Keterampilan', 'Keahlian Teknis'],
    interests: ['Minat', 'Hobi'],
  },
  Italian: {
    summary: ['Profilo', 'Profilo professionale', 'Sommario', 'Chi sono'],
    competencies: ['Competenze', 'Competenze chiave', 'Competenze principali'],
    experience: ['Esperienza professionale', 'Esperienze professionali', 'Esperienza lavorativa', 'Percorso professionale'],
    projects: ['Progetti', 'Progetti selezionati', 'Progetti personali'],
    education: ['Istruzione e formazione', 'Istruzione', 'Formazione', 'Titoli di studio'],
    certifications: ['Certificazioni', 'Certificati'],
    awards: ['Premi', 'Premi e riconoscimenti'],
    skills: ['Competenze tecniche', 'Conoscenze tecniche', 'Capacità tecniche'],
    interests: ['Interessi'],
  },
  Japanese: {
    summary: ['職務要約', '自己PR', 'プロフィール'],
    competencies: ['コアスキル'],
    experience: ['職務経歴', '職歴'],
    projects: ['プロジェクト'],
    education: ['学歴'],
    certifications: ['資格', '資格・免許'],
    awards: ['受賞歴'],
    skills: ['スキル', 'テクニカルスキル'],
    interests: ['趣味'],
  },
  Korean: {
    summary: ['요약', '자기소개'],
    competencies: ['핵심 역량'],
    experience: ['경력', '경력 사항'],
    projects: ['주요 프로젝트'],
    education: ['학력'],
    certifications: ['자격증'],
    awards: ['수상 경력'],
    skills: ['역량', '기술 역량'],
    interests: ['관심사'],
  },
  Norwegian: {
    summary: ['Sammendrag', 'Om meg'],
    competencies: ['Kjernekompetanse'],
    experience: ['Arbeidserfaring', 'Yrkeserfaring'],
    projects: ['Prosjekter'],
    education: ['Utdanning', 'Utdannelse'],
    certifications: ['Sertifiseringer', 'Sertifikater'],
    awards: ['Utmerkelser'],
    skills: ['Kompetanse', 'Ferdigheter', 'Tekniske ferdigheter'],
  },
  Polish: {
    summary: ['Podsumowanie zawodowe'],
    competencies: ['Kompetencje kluczowe', 'Kluczowe kompetencje'],
    experience: ['Doświadczenie zawodowe', 'Przebieg kariery'],
    education: ['Wykształcenie', 'Wyksztalcenie'],
    certifications: ['Certyfikaty'],
    skills: ['Umiejętności', 'Umiejetnosci'],
  },
  Portuguese: {
    summary: ['Resumo Profissional', 'Resumo', 'Perfil Profissional', 'Sobre Mim'],
    competencies: ['Competências', 'Competências Principais', 'Competências-Chave'],
    experience: ['Experiência Profissional', 'Experiencia Profissional', 'Histórico Profissional'],
    projects: ['Projetos', 'Projetos Pessoais'],
    education: ['Formação', 'Formação Acadêmica', 'Formação Académica', 'Educação'],
    certifications: ['Certificações', 'Certificados'],
    awards: ['Prêmios e Reconhecimentos'],
    skills: ['Competências Técnicas', 'Habilidades Técnicas', 'Conhecimentos Técnicos'],
    interests: ['Interesses'],
  },
  Russian: {
    summary: ['О себе', 'Обо мне', 'Профиль'],
    competencies: ['Ключевые навыки', 'Ключевые компетенции'],
    experience: ['Опыт работы', 'Профессиональный опыт'],
    projects: ['Проекты'],
    education: ['Образование'],
    certifications: ['Сертификаты'],
    awards: ['Награды'],
    skills: ['Навыки', 'Технические навыки'],
    interests: ['Интересы', 'Хобби'],
  },
  'Simplified Chinese': {
    summary: ['专业摘要', '个人简介'],
    competencies: ['核心竞争力', '核心能力'],
    experience: ['工作经历', '工作经验'],
    projects: ['项目', '项目经验', '精选项目'],
    education: ['学历', '教育经历'],
    certifications: ['证书', '资格认证', '认证'],
    awards: ['荣誉'],
    skills: ['技能', '专长', '技术栈'],
    interests: ['兴趣'],
  },
  Spanish: {
    summary: ['Perfil Profesional', 'Resumen Profesional'],
    competencies: ['Competencias', 'Competencias Clave'],
    experience: ['Experiencia Profesional', 'Experiencia Laboral'],
    projects: ['Proyectos', 'Proyectos y Laboratorios'],
    education: ['Formación', 'Formacion', 'Educación'],
    certifications: ['Certificaciones'],
    awards: ['Premios y Reconocimientos'],
    skills: ['Habilidades', 'Habilidades Técnicas', 'Herramientas e Idiomas'],
    interests: ['Intereses'],
  },
  'Traditional Chinese': {
    summary: ['專業摘要', '個人簡介'],
    competencies: ['核心競爭力'],
    experience: ['工作經歷', '工作經驗'],
    projects: ['專案經驗'],
    education: ['學歷', '教育背景'],
    certifications: ['證照', '專業證照'],
    awards: ['獲獎'],
    skills: ['技能', '技術能力'],
    interests: ['興趣'],
  },
  Turkish: {
    summary: ['Özet', 'Profil', 'Profesyonel Özet', 'Hakkımda'],
    competencies: ['Yetkinlikler', 'Temel Yetkinlikler'],
    experience: ['İş Deneyimi', 'İş Deneyimleri', 'Deneyim', 'Profesyonel Deneyim'],
    projects: ['Projeler', 'Öne Çıkan Projeler'],
    education: ['Eğitim', 'Eğitim Bilgileri'],
    certifications: ['Sertifikalar'],
    awards: ['Ödüller'],
    skills: ['Beceriler', 'Teknik Beceriler', 'Yetenekler'],
    interests: ['İlgi Alanları', 'Hobiler'],
  },
  Ukrainian: {
    summary: ['Про себе', 'Профіль'],
    competencies: ['Ключові навички', 'Компетенції'],
    experience: ['Досвід роботи', 'Професійний досвід'],
    projects: ['Проєкти', 'Проекти'],
    education: ['Освіта'],
    certifications: ['Сертифікати'],
    awards: ['Нагороди'],
    skills: ['Навички', 'Технічні навички'],
    interests: ['Інтереси', 'Хобі'],
  },
  Vietnamese: {
    summary: ['Tóm tắt', 'Giới thiệu bản thân', 'Mục tiêu nghề nghiệp'],
    competencies: ['Năng lực cốt lõi'],
    experience: ['Kinh nghiệm làm việc', 'Kinh nghiệm', 'Lịch sử nghề nghiệp', 'Quá trình làm việc'],
    projects: ['Dự án', 'Dự án tiêu biểu'],
    education: ['Học vấn', 'Trình độ học vấn'],
    certifications: ['Chứng chỉ'],
    awards: ['Giải thưởng'],
    skills: ['Kỹ năng', 'Kỹ năng chuyên môn', 'Ky nang'],
    interests: ['Sở thích'],
  },
};

const html = (titles) => titles.map((title) => `<div class="section-title">${title}</div>`).join('\n');
const markdown = (titles) => ['# CV', ...titles.map((title) => `## ${title}`)].join('\n\n');
// The markers of the template are in English, whatever language the headings are in.
const MARKERS = { summary: 'PROFESSIONAL SUMMARY', experience: 'WORK EXPERIENCE', education: 'EDUCATION', skills: 'SKILLS', interests: 'INTERESTS' };
const page = (sections) => `<!DOCTYPE html>\n<html>\n<head><title>CV</title></head>\n<body>\n<div class="cv">\n${sections
  .map(([key, title]) => `  <!-- ${MARKERS[key]} -->\n  <div class="section">\n    <div class="section-title">${title}</div>\n    <p>${title}</p>\n  </div>\n`)
  .join('\n')}</div>\n</body>\n</html>\n`;
const titlesOf = (out) => [...out.matchAll(/class="section-title">([^<]*)</g)].map((match) => match[1]);

for (const [language, names] of Object.entries(LANGUAGES)) {
  const first = (...keys) => keys.map((key) => names[key][0]);

  test(`${language}: each heading is known`, () => {
    const missed = Object.entries(names).flatMap(([key, titles]) => titles
      .filter((title) => sectionKey(title) !== key)
      .map((title) => `${title} => ${sectionKey(title)} (expected ${key})`));
    assert.deepEqual(missed, []);
  });

  test(`${language}: a CV in another order than cv.md is refused`, () => {
    const titles = first('summary', 'competencies', 'experience', 'education');
    assert.throws(() => validateCvSectionOrder(html(titles.toReversed()), markdown(titles)), /diverges from cv\.md/);
  });

  test(`${language}: cv.sections moves the sections`, () => {
    const input = page(['summary', 'experience', 'education', 'skills'].map((key) => [key, names[key][0]]));
    const order = ['summary', 'skills', 'experience', 'education'];
    assert.deepEqual(titlesOf(reorderCvSections(input, order)), first(...order));
  });
}

test('cv.sections moves a heading with either apostrophe', () => {
  for (const [summary, skills, interests] of [
    ['Résumé', 'Compétences techniques', 'Centres d’intérêt'],
    ['Profiel', 'Vaardigheden', "Hobby's"],
    ['Profiel', 'Vaardigheden', 'Hobby’s'],
  ]) {
    const input = page([['summary', summary], ['skills', skills], ['interests', interests]]);
    assert.deepEqual(titlesOf(reorderCvSections(input, ['summary', 'interests', 'skills'])), [summary, interests, skills]);
  }
});

test('a CV in any language is compared with a cv.md in English', () => {
  const english = markdown(['Professional Summary', 'Work Experience', 'Education', 'Certifications', 'Skills']);
  const check = (titles, options) => validateCvSectionOrder(html(titles), english, options);
  const polish = ['Podsumowanie zawodowe', 'Wykształcenie', 'Doświadczenie zawodowe'];
  for (const educationFirst of [polish, ['Professional Summary', 'Education', 'Work Experience'], ['專業摘要', '學歷', '工作經歷']]) {
    assert.throws(() => check(educationFirst), /diverges from cv\.md/, educationFirst.join(', '));
  }
  check(['Podsumowanie zawodowe', 'Kompetencje kluczowe', 'Doświadczenie zawodowe', 'Wykształcenie', 'Certyfikaty', 'Umiejętności']);
  check(['专业摘要', '工作经历', '学历', '证书', '技能']);
  check(polish, { allowReorder: true });
});
