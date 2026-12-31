# What Callback does, and what it never does

The short version is in the [README](../README.md). [WHY.md](WHY.md) says what studies found about the rules behind it.

## What it does by itself

The mornings and the alerts begin once you say yes to them: at the end of the first talk, on Today, or in Settings. Your Gmail needs a yes of its own. All of it needs your computer to be on.

- **Every morning at seven**, it looks for new jobs, removes the closed ones, reads the ones that suit you best and gets the best few ready, until six are waiting for you to send. If the computer is asleep or off then, it starts when the computer is on again and you are signed in. When no search ran for a day and a half, Today says so. When you have not opened Callback for more than three days, it gets no more of them ready until you are back.
- **It tells you when something matters:** a company invites you, sends a test or makes an offer, a talk begins in an hour or is over, new jobs are ready, or a day after signing has come. It does so at most three times a day, and says nothing from nine in the evening until eight in the morning. Only the alert an hour before a talk comes at any hour, and on top of the three. A no is never an alert. You see it when you open Callback.
- **When a company writes back**, Callback sees it by itself once you connect your Gmail, with one press in Settings. It looks every two hours while Callback runs, and every morning, only for companies where you applied or have an application ready. It says what they mean, writes your reply, and turns the times they offer into buttons in your own time zone. One press puts the time into your reply and the interview on its day. Once nothing is left to fill in, the reply is in your Gmail drafts, and you press Send. With another mail program, save the email in a folder that Callback makes for it, or paste the message. The message can also be from a stranger with an offer, and it says when that reads like a scam.
- **After you apply**, it saves that you did when the employer's page thanks you, also with Callback's own page closed. A receipt in a connected Gmail does the same. If that window closed before the thanks, Today asks you once whether it went out. Then it keeps the days: when to write to somebody there, when to follow up, and when to stop. No follow-up falls on a weekend. With the mornings on, it also gets the next best job ready.
- **It leaves you part of your Claude plan.** What it begins by itself waits when less than 30% of the plan is left for the five hours, or for the week when that week has more than a day to go. Today says until when. What you ask for does not wait, and nor does an answer from a company. You can turn that off in Settings, or let it go on for this time.
- **It copies your files once a week**, and keeps the newest four of these copies. A copy that you made yourself is never removed.
- **On a Mac that is plugged in**, it keeps the computer awake while it works, and only then.

## What it does when you ask

- **When your CV does not say it all**, it looks through your GitHub, private repositories too, and the folders you choose. It asks you about the rest, and shows you the exact lines to add. Nothing goes in without your yes.
- **It says which job comes first, and why.** It lays the best ones side by side with everything you told it, and you can compare two or three of them yourself. A job that is close, at a company where you know somebody, is one to ask about first. It looks for signs that a job has closed or is fake, and says so when it cannot tell.
- **When LinkedIn, Naukri or another site emails you new jobs**, give it the whole email. It looks for each job at the employer, reads the ones it finds, and tells you which ones to open yourself. It never opens the links to those sites.
- **While you fill in a form**, it opens the employer's own page and puts in what it knows. It reads the form when you look at an application that is ready, so that there is less to wait for. You check it and press Submit.
- **You change its CV like a Word document.** Every word, size, colour, margin and section is yours to change, and the page on the screen is the page that prints. It checks what you save against your own history.
- **Before an interview**, it knows the CV and letter you sent and practises with you on what they are likely to ask. The calendar file of an interview has an alarm one hour before.
- **When an offer comes**, it reads it line by line, says what is missing and what to ask for.

## Who to write to

For each application worth sending, Callback looks up who leads the team, who hires for it, and who would be a colleague there. It names somebody only when a page that Claude's web search found says that they work there, and it shows you that page. When it is not sure of anybody, it says so.

- **The message is ready before you open the job:** a short line for the LinkedIn invitation, and a message for after they accept. One press copies it and opens LinkedIn. You send it.
- **One person at a time.** If nobody answers in three days, it brings you the next one, for up to two weeks. After one week, it is also time to follow up.
- **People you know come first.** Give it the list of connections that LinkedIn lets you download, once, and it helps you ask them for a referral. For somebody from your college or a past employer, it gives you the LinkedIn search and writes the message once you say who you found.
- **When a company has no job open for you**, it can work out what they seem to need, and write that note as well. It tells you when it would not send it.

## What it never does

- Press Submit, send a message, post anything or make an account for you. In a form, [code keeps it off the button](../web/src/lib/apply/submit-guard.mjs).
- Put a number, a quote or a link in your CV that is not in your own history. A letter or an answer can also use what the job post says, but only about the job. [Code checks every draft](../agent/grounding.mjs) for that.
- Track you. There are no analytics, and no server that sees your files. A company's own careers page can hold trackers, and they load when Callback opens that page to read a job, as they would in your browser.
- Ask for your Claude password. You sign in to Claude Code yourself, with Anthropic.

## Who decides

**Claude does the reading and writing. Code makes the decisions that must not be wrong.** Haiku sorts titles, Sonnet reads posts and researches companies, and Opus weighs jobs, writes, reviews and coaches. Code works out the score from what Claude read, decides whether a job can be trusted, and rejects any draft with a number, quote or link that neither your history nor the job gives. A rejected draft goes back with the reason and is fixed, not started again.
