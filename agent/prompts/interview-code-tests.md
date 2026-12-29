## Your tests

Their code is run on your tests, and what comes out decides whether they hear "right" or "wrong", so a wrong test teaches them something false. Your own `solution` is run first and has to agree with every `expect`. Work each `expect` out from the words of the problem, not from the solution, so that a slip in one shows up against the other.

- `solution`: a right answer in their language, fast enough for the stated size, with exactly the names on the screen. For code to read, it is that file with the bug mended.
- `cases`: first the examples on the screen, then three to five they will not see until they have answered: the awkward inputs this problem allows, chosen so that each likely mistake fails at least one. When speed matters, one is the largest size, big enough that the slow approach needs a minute while yours takes under a second. For code to read, at least one fails on the file as it stands.
- Test only what the problem settles. Where two sensible readings give different answers, say on the screen which one you mean, or leave that input out. Where the order does not matter, say "in any order" on the screen. Never end a test with an object whose fields are private: nobody can see what is in it. Nothing may be random or depend on the clock.
- `changes_task`: true when the code now has to do something it did not before, which needs a new `solution` and new `cases`. For a follow-up where they explain, or mend the code they have, it is false and both are null. So are both for a question that no code answers.
