# Application forms in Austria

<!-- agent/market.mjs puts this section into what Claude reads before it answers a form, by its heading. -->

## Austria-specific fields

- **Gehaltsvorstellung / expected salary:** annual gross from `profile.yml`,
  labelled as annual gross including the 13th and 14th salary. If the field
  asks for a monthly figure, enter the monthly gross and add "× 14" where the
  form allows free text. Never enter a net figure unless the field asks for
  net, and never a figure below the posting's own stated minimum without
  asking the candidate (it usually means a unit mismatch).
- **Aktuelles Gehalt / current salary:** the candidate's choice. Default to
  "Ask candidate: ..." and suggest answering with the expected salary instead.
  Never invent a current salary.
- **Kündigungsfrist / notice period:** the candidate's real notice period,
  from them or their contract. Never fill in the statutory default.
- **Frühestmöglicher Eintritt / earliest start date:** derive it from the
  candidate's notice period only when they have given it; otherwise ask.
- **Arbeitserlaubnis / right to work:** from the profile only. An EU/EEA/Swiss
  citizen needs no permit; never state a citizenship or permit the profile
  does not state. If the form only offers Yes/No, answer from the profile and
  put any permit need in a free-text field.
- **Titel / academic title:** exactly as `cv.md` states it. Leave the field
  empty when `cv.md` has none.
- **Geburtsdatum, Familienstand, Foto / date of birth, marital status, photo:**
  optional in Austria. Leave them empty unless the candidate supplies them or
  the profile enables a photo, and say so in the Notes.
- **Zeugnisse / certificates and references:** upload only what the candidate
  provides; otherwise "available on request".
- **Sprachkenntnisse / languages:** CEFR levels (A1-C2) from `cv.md` or the
  profile. Never inflate a level.
- **"Wie sind Sie auf uns aufmerksam geworden?" / "How did you hear about
  us?":** the candidate's actual source. Never select LinkedIn or karriere.at
  unless it genuinely was the source.
- **Cover letter / Motivationsschreiben:** one page, PDF matching the CV
  design, posting quotes mapped to proof points. In German, formal "Sie".
  Include it whenever the form allows.
