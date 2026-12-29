# Hangout bot

A Telegram bot that helps a group of friends agree on when and where to meet.

1. Someone sends `/hangout Dinner` in the group and chooses the possible days, a deadline and the fewest people needed.
2. Everyone taps the mornings, afternoons and evenings when they are free, suggests places, and ticks every place they would be happy with.
3. At the deadline, the bot picks the time when most people are free, then the place most of those people like. The starter breaks ties. If they don't within 3 hours, the earliest option wins.
4. The group gets the day, time, map link and who is coming, plus a reminder 3 hours before.

It runs on [Telegram Serverless](https://core.telegram.org/bots/serverless), which hosts the code, the database, the timer and the page.

## Where things are

- `tgcloud/lib/rules.js` and `planner.js`: the planning rules, and what people can do.
- `tgcloud/lib/messages.js`: every word the bot says in the group.
- `tgcloud/handlers/`, `endpoints/`, `tasks/`: what runs on a group message, a tap on the page, and the timer.
- `web/`: the page that opens inside Telegram. Plain HTML, CSS and JavaScript, with no build step.
- `test/`: the tests, with a stand-in for Telegram's platform. Run them with `npm install`, then `npm test`.

## Put it online

1. In [@BotFather](https://t.me/BotFather), create a bot with `/newbot`. Open it, choose **Serverless** and turn it on.
2. Copy the token under **Serverless → CLI Access**, then run `npx tgcloud login` and paste it. Never commit it.
3. Run `npm run deploy`, then `npx tgcloud migrate` to create the table.
4. In BotFather, use `/newapp` to add the page. Its address is the one that the deploy printed, and its short name must be `plan`.
5. In BotFather, use `/setcommands` to add `hangout - Plan a hangout`.
6. Add the bot to your group and send `/hangout`.
