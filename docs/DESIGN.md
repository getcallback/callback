# How Callback looks and speaks

Callback is a talent agent for software and AI engineers. It should feel like safe hands and ambition: quiet, soft and exact, like a very good private office. The best example of every rule here is the Jobs screen, `web/src/components/job-list/`.

It is the Mail of a job search: places at the left, a list, and what is open. Somebody who has a Mac knows it before they read a word, so where the Mac has a way to do something, it is done that way.

## The one idea

**The work is the picture.** What stands out on a screen is something real: a company's own logo, their CV as a sheet of paper, the letter beside it. The app around it stays almost colourless so those can be seen. Nothing decorates.

**One thing is said out loud.** The one thing a page is about lies on deep green, in the largest letters. Everything else on that page is quiet.

## Colour

The surfaces are warm greys, close to paper, and there is one deep green, Evergreen. Green only ever means real, ready or go: it is the ground of the one thing that waits (`panel`), the main button and a link, and nothing else. In the dark the greys lie one above the other, each a little lighter: the menu, the page, a frame on it, and what floats over it. What is true of most rows of a list is not said there: a row shows what sets it apart, one thing at most, and the job itself says the rest. Tokens live in `web/src/app/globals.css`. Use the names, never a hex value.

| Name | For |
|---|---|
| `canvas`, `page` | The menu, and the desk that paper lies on; the page you read on |
| `soft`, `raised` | A frame on the page; a menu or dialog above it |
| `key`, `pick` | A quiet button; what is chosen: a place in the menu, a row of a list |
| `fill`, `fill-strong` | A search field, the ground of a few views, a row under the pointer; the same while it is pressed |
| `ink`, `quiet` | Text; less important text |
| `accent`, `wash` | Links, the chosen filter and Verified where a job is read; the tint behind a chosen filter |
| `action`, `action-ink` | The one main button |
| `chosen`, `chosen-ink` | The chosen row of a list while the keyboard is on it. Without the keyboard it is `pick` |
| `line`, `edge` | A rule between things; the edge of a tick box |
| `careful`, `problem` | Check first; went wrong. Always with a word, never colour alone |
| `code-word`, `code-value` | In the code editor only: the language's own words; strings and numbers |

## One rhythm

One small set of sizes, spaces, widths, corners and movements, used the same way on every page. It lives in `web/src/app/globals.css`. Tailwind's own steps are switched off, so a class outside the set draws nothing, and `web/tests/lib/rhythm.test.mjs` names it. When two steps are both fine, take the calmer one. In pixels:

| What | The set | For |
|---|---|---|
| Type | 13, 15, 16, 19, 28, 42 (`xs`, `sm`, `base`, `lg`, `2xl`, `3xl`) | A second line under something larger; lists; reading; the title of a section; of a page; the one thing on Today. A long title is 24 (`xl`) in a narrow pane. 11 (`2xs`) is only for the name under a sign in the strip |
| Weight | 400, 500, 600 | Reading; what can be pressed; titles |
| Space | 4, 8, 12, 16, 20, 24 | Inside a thing: 8 between buttons, 12 under a title and in a row, 16 between fields, 24 above the buttons |
| | 40, 48, 96 | Between the parts of a page; at its edge; at its end |
| Height | 32, 36, 40, 44, 56 | A small button; a row of the menu; a button; a field, and anything pressed on a phone; the bar on a phone |
| | 96, 160, 256 | A box for a short text, a long one, a page |
| Width | 24, 36, 44, 59rem (`field`, `sentence`, `reading`, `page`) | A short field; a few lines; what belongs to a text; a whole page. The text itself is never wider than 50 to 75 of its own letters. A paragraph does that by itself, and other words take `letters` |
| Corner | 3, 6, 10, 12, 16, 22 (`paper`, `sm`, `lg`, `xl`, `2xl`, `3xl`) | Paper; a tick box; a logo or a small button; a button, a field, a row; a frame, and the page in its window; a dialog and the panel |
| Movement | 160ms | An answer to a press. Opening a page of news, once: 420ms. Nothing under reduced motion |

The same thing looks the same everywhere, so use the part that is there:

- **A page** has one left edge and one right edge (`page-edge`, `Page`), and its first line starts 32px from the top, 24px on a phone (`page-top`), so titles do not jump from page to page.
- **What belongs together** lies in one soft frame: `rows` for a list of words, 12px above and below and a line between them, `lines` when the rows bring their own room, `frame` for anything else. Inside another frame only the lines are drawn. A row that opens something is `row`, and has no lines.
- **What opens** is `Fold` for a part of a page, with its fact at the far end, and a plain `<details>` for anything smaller. Those that follow each other are one frame. The mark at its left comes by itself.
- **The one thing a page is about** sits on a `panel`, one on a page at most. Buttons, links and fields on it take its colours by themselves, because it gives the names of the colours other values.
- **A page of one column** stands in the middle of its room (`Page narrow`).
- **What a page is for** is `foot` when the page is longer than the screen: its button stays at the foot of the screen while they read. The buttons of a job stay at the top, in one line, and on a phone at the foot for as long as there is something to say no to (`Reader`). They are what the person can decide. A way out to read more, such as the post, is a link among the facts above them. In a window that is very low nothing stays.
- **The way back** is `Back`. It goes where the browser's own Back goes, so a list is as they left it. A job opened from the comparison leads back to that.
- **A link** inside a sentence is `link`. One that stands by itself is `link-alone`: its words are in the same place, and on a phone it is as big as a finger.
- **Words somebody said** stand behind a grey line: `border-l-2 border-line pl-4`.
- **An empty screen** is `Empty`: what will be here, and the way to start.
- **Code** is `code`.

## Shape

- What sits inside is never rounder than what holds it.
- On a Mac the page is a sheet with round corners on the ground of the window, 8px from its edges. In a browser one hairline stands between the menu and the page. One stands between a list and what is open.
- **There is one light, and it comes from above.** What lies on the page catches it at its top edge and throws a small shadow down. So depth says what a thing is for:

| Shadow | For |
|---|---|
| `lift` (in `frame`, `rows`, `lines`), `shadow-ring` | A frame on the page, and the sign of a company |
| `shadow-key`, `shadow-down` | A quiet button stands up like a key, and goes down by 1px when it is pressed |
| `shadow-go` | The one main button, with the light on its top (`lit`) |
| `shadow-pick` | What is chosen lies on top, like the sheet it opens |
| `shadow-well` | Where something is typed or chosen lies a little deeper |
| `shadow-float` | Menus and dialogs, and nothing else |
| `shadow-paper` | Paper. It lies on `canvas`, never on white. A CV sheet appears once its words are drawn |

  Never a second light, a coloured one, or one that moves. With more contrast asked for, lines do all of this.
- Space separates first, a frame holds what belongs together, and a line parts its rows. A frame is never there for its own sake, and never in a grid.

## Type

One font, Barlow, and nothing else: in the app, in the window around it, on the website and on paper.

- **Barlow Screen** is for everything that is read on a screen. It is Barlow 4% larger, with more room between words, capitals in the middle of a line, and a "₹" (`templates/fonts/screen.py` makes it, and says why). In the window on a Mac, `desktop/Font.swift` gives it to what macOS draws: the sidebar, the title, the menus.
- **Barlow** is for paper: a CV and a letter, in the PDF, in the editor and as a small picture (`as-a-cv`). It is never a setting.
- What Barlow lacks is made of its own shapes (`templates/fonts/letters.py`). Only a script that it does not have, such as Chinese or Arabic, comes from the computer.
- Titles, from 24px on, are semibold, and nothing is bolder. Nothing sets `letter-spacing`, except the two sizes of the website that are larger than any in the app.
- Numbers that run while somebody looks, and amounts under each other, use `tabular-nums`. Nothing else does: it tears "11" apart. Only code that somebody writes or reads in an interview has the system's own font for code, because its columns have to stand under each other.

The CV has one template. Everything else in it can be changed, each size within the limits a reader can still read.

## Layout

- Give each screen the layout its job needs. Never the same grid of cards twice.
- One main button per screen. Everything else is a quiet button or a plain link.
- Every screen works at 390px wide, by keyboard, and in both themes.
- **The window decides only about the menu.** Under 640px (`strip`) it is a bar at the bottom, where a thumb is: four places, and the rest under More. From there it is a strip of signs at the left, each with its name under it, so half a screen beside the form of an employer has every place one press away. From 1,280px (`words`) it has its words.
- **The page decides about everything in it**, by the room the menu leaves (`@container page`). From 54rem a list stands beside what it opens (`@two/page:`), from 64rem a page without a list has a second column (`@beside/page:`), and from 92rem there is room for all three (`@three/page:`). Code asks the same question with `fits` in `web/src/lib/room.ts`.
- **What is inside a pane goes by that pane**: `@sentence:` and `@reading:`. So nothing gets narrower when the window gets wider.
- When a pane comes or goes, what somebody reads stays where it is on the screen (`useSamePlace`).
- On a phone people read and decide. Nothing stays at the top.
- `finger:` is for what is pressed by one: a phone, also on its side, and a tablet. Such a thing is 44 high. What stays at the bottom starts at `--floor`, above the menu and the line at the foot of a phone.
- `web/tests/lib/sizes.browser.test.mjs` opens every page at every size, right before and after each of these steps.
- Try a job title of 150 letters and a single word of 90. Text wraps and never pushes the page sideways.

## In its own window on a Mac

The window draws what every Mac app has: the sidebar, the toolbar, the menu bar and the sheets, with the glass and the signs of the system. The page draws only what lies on its sheet, so it is at home beside Mail and Notes, and nothing stands twice.

- **Letters and measures are those of a Mac.** 12 for what is said beside, 13 for a row or a button, 15 to read, 17 and 22 for titles. The sidebar has its large size, 15 on a row of 34, because it stands beside a page that is read at 15. A small button is 28 high, and the others are 32. All of it is in one place, under `html[data-window="mac"]` in `globals.css`, so a page needs no size of its own for it.
- **The toolbar says the title and has Back.** A page there keeps its `h1` for a screen reader only (`in-data-[window=mac]:sr-only`), and `Back` hides itself. A page that says what happened shows it (`Page news`). The title of what is open stays, because the toolbar speaks of the place.
- **A chosen row** has the colour that the person chose for their Mac, and is grey behind another window.
- **What a page can do** is in the menu bar with its key, because every such button is a command (`useCommand`). What it cannot do now is grey there and never hidden.
- **Settings** is a window of its own under ⌘ and the comma, with its eight parts in the toolbar, one at a time. It is always as high as the part, also when something opens in it, until it fills the screen.
- **A CV or a letter is a file.** Space shows it, and it can be shared, printed and dragged into an email.
- **A question with one way on** is a sheet of the window (`ask`). Escape is always no.
- **Under the right button** a place of ours opens in a tab or a window, and has no address to copy or share, because that works only on this Mac.
- **The hand** is only for a link among words and for what opens in the browser. Everything else keeps the arrow.

Nothing exists only in the window. In a browser the page has its own menu, title and Back.

## In a list

A page with a list opens on the few things to look at first, five or at most ten, so it is seen whole. Under them each other list is one line with its name and its number (`ListLine`), and a place of its own that Back leaves again (`ListHead`). The search on the first page goes through all of the lists. A row says who it is, what it is, its score, and at most one word that matters, on a line of its own, so it is always in the same place. Where the list stands alone, as on a phone, the first few jobs also say in one sentence why they are there.

A list beside what it opens is `PickList`, and nothing else. It brings the keys of a list on a Mac, so no page writes its own:

| Key | Does |
|---|---|
| Tab | Stops at one row only, the chosen one, and goes on to what is open |
| Up, Down, Page Up, Page Down, Home, End | Another row, and what is open follows |
| Letters | The next row that begins with them, by its title, its company or its name. A pause of a second starts anew |
| Space, Shift and Space | Read on in what is open, while the keyboard stays in the list |
| Return, Right | Into what is open, to its title |
| Left, Escape | From there back to the same row |
| Down, in the search over the list | To the row that is open |

- No letter does anything else. What changes something is a command (`useCommand`), with its own key and an Undo.
- When a row goes or comes back, the keyboard goes along to the one that is open then.
- A row counts as opened after 1.5 seconds, or at once with Return or a click (`onRead`). A walk past it marks nothing.
- The rows are links, so each opens in a window of its own too.

## Under the pointer

- Everything that can be pressed answers: a row fills, a link gets its line, and a button goes down when it is pressed (`row`, `press`, `link`). Nothing that cannot be pressed changes.
- It answers on the way down, before any work: what has a ground turns a shade deeper (`answers`, which `row` and `press` have), and words without one step back (`dims`). Beside its page, a row is chosen then too, when it is pressed with a mouse.
- Where a press brings the next question to the same place, the second click of a double click answers nothing (`once`, in the first meeting).
- What they did shows first and is saved after. When it did not save, it goes back and says so. The words of a button change only for a wait that is longer than a blink, and keep their room (`AsWide`).
- While I work on something longer, a dot breathes before the words that say how far I am (`at-work`). When it takes minutes, its parts stand there in order (`Steps`): what is done with a tick, the one I am at, and what comes after. They can always leave.
- The whole of a thing reacts, up to its edge, and nothing moves out from under the pointer.
- Movement only when something changes because of the user.
- **A choice does not move.** The chosen row, the place in the menu and the page beside the list change in the same moment, as on a Mac. Only the key under a few views slides to the next one (`Tabs`), and the view does not wait for it.
- **What goes or comes does**, for 140 to 240ms: the rows close the gap of the one that left (`Glide` in `PickList`), "Go to" comes forward, a fold unrolls, a tick draws itself when a part is done while they look on, and where there is room for one pane, what a row opens comes from the right and the list from the left. Nothing moves at the first look at a page, or when a list is narrowed or put in another order.
- **Nothing grey for less than a moment.** What a row opens is read ahead when it is pressed, and when it stands beside the open one (`readAhead`). A shape shows after 200ms (`late`).

## What I do alone, and what I ask

The person should be able to rest. The measure is how little of their day I take, while nothing they would want to decide is decided for them.

**I just do it, and tell them after**, when it is private and can be undone: finding, checking, studying, preparing, drafting a message before its day, looking again at a job, using a fact they already gave me, saving a clear no they pasted. An application without a word for a month moves to "No answer" and leaves the counts: Today says it once, with Undo, and it comes back when they paste what the company wrote. I cannot see their mail, and the page says so once, right after they apply.

**I ask first** for three reasons only:

1. Only they know it, and it cannot be looked up: a notice period, a visa, whether a line about them is true.
2. It leaves the computer or commits them: send, submit, sign, delete. There the button is the question.
3. It is a real choice about their life or taste, and the options are close or costly to get wrong.

**I never** ask what is in their files or can be looked up, ask twice, ask to seem careful, ask permission to do my job, or hide a guess where a question belonged.

Every question lives in one queue, `agent/questions.mjs`, and is answered on Today:

- One sentence, why I ask in a few words, and the answers as buttons, my recommendation first. On a fact I recommend nothing, because a nudge invites a guess. A box only when words are needed.
- It says what I do if they do not answer, and that is what happens. No question stops other work.
- At most three wait at a time. One that holds up something ready is asked at once, the rest one a day. After a week without an answer it leaves Today and stays under You.
- Jobs stand on Today for a week and then make room for the next. While an offer is open, none are listed: they wait on Jobs.
- It is asked once. The answer is kept with its date, used everywhere, and changed or taken back under You.
- When its reason goes, so does the question.
- Lines of their jobs that name a thing and not what they did with it (`agent/unsaid.mjs`) are one question, five lines at most, with an answer and an Undo for each. It comes on the last page of the first start, before the first CV, or once on Today. A press changes that one line in `cv.md`. When I am not sure that a line is one of these, I do not ask.
- After twenty applications without a call, one question proposes one change: how the CV starts, another title, or a note to someone first. It says which facts of theirs it follows from, stays away while an offer is open, an interview is a day off or a no is new, and comes once for each such stretch.
- One question is for me and not for them: a star on GitHub. It comes on one day only, from the day after their first application, behind everything else, and never on a day that has nothing else for them. Either answer ends it, and they press the star themselves.
- One part of the queue is asked elsewhere: the talk about their work (`agent/talk.mjs`), up to eight questions one after the other at `/you/talk`, when they choose to. They stop at any moment and go on another day. What they said goes on the CV only as a line they have said yes to.

Everything they have done is in one place, `/you/work`. They tell me, in one box for words, links and files, and I work out what it is. Or I look myself: first only at names, then they tick what I may open. Or I ask. All three end in the same lines, each with where its facts came from. A line I found goes into their history and not onto the CV they start from, because there can be forty of them and that page is one page. Work that belongs to an employer is never ticked for them, and its name stays out of the lines.

Once they sign, the search rests: no looking, no preparing, no alerts about jobs. I bring up only what other people wait for, the days of leaving one job for the next, and every three months what they finished there. With each day to resign I say to wait while a signature, a background check or a visa is open. Their last day in the old job is worth one alert, because their papers are easiest to get while they are there. In the first 90 days one quiet line leads to their plan and their papers, and one comes before a probation ends. I never count what they have not done. One button starts the search again, and then I ask about the job that their CV does not have yet. Work on a post of long ago does not come back.

What I learn from what they do, I propose as one rule in one sentence, after the third time. Yes changes a setting they can see. No ends it. Nothing is learned silently.

## Never

Gradients that are not the one light, glow, glass, sparkles, emoji. Cards in grids. Big-number boxes. Small capital labels. Coloured pills. An icon beside every line. Arrows on links that stay in the app. Details joined with middle dots. A chat box as the answer to everything. Things fading in as they load. Made-up numbers.

## Words

The agent speaks as "I" to "you", like a good agent on the phone: direct, specific, calm.

- Short. A sentence says one thing, and a screen says it once. What they see, can guess, or find out with a press is not explained. How it works inside, how long it takes and why I ask are left out, unless it changes what they do next: money, a day that passes, something that cannot be undone, what leaves their computer.
- Never down to them. No comfort or praise they did not ask for, no telling them how they feel or what they can manage, and nothing about why they are looking.
- Every word in full: "I have read it", "it is ready". This holds in what Claude writes too, and in comments and commits. Other people's words stay as they wrote them. When a full form sounds stiff, say it another way: "Time to find you some jobs".
- Say what happened and what to do: "The job at Lumen Labs closes on Friday. Your CV is ready."
- A button says what it does, and the result uses the same word.
- An error names what went wrong and how to fix it. It never apologises and never says "Oops".
- An empty screen says what will be here and gives the way to start.
- Bad news comes with what it means, what is still going and whether anything has to be done, in that order. Questions about it wait a couple of days. After time away, the dates that passed come first, and "Nothing is lost" is said only when it is true.
- No exclamation marks, no "Welcome back", no "AI-powered", no dashes used as pauses.
- A day is "Mon 4 Jan" in a list or a fact, "Monday 4 January" in a headline and for a last day, and "4 January" where the day of the week says nothing. The year is said only when the day is far away, and a time is "3:30 pm". `web/src/lib/interviews/words.mjs` and `applications.mjs` beside it write all of them.
- A thing has one name everywhere: job, company, application, interview, CV, letter, answers, agent.
