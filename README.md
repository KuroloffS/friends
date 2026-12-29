# Hangout bot

A Telegram bot that helps a group of friends agree on when and where to meet.

1. Someone sends `/hangout Dinner` in the group and chooses the possible days, a deadline and the fewest people needed.
2. Everyone taps the mornings, afternoons and evenings when they are free, suggests places, and ticks every place they would be happy with.
3. At the deadline, the bot picks the time when most people are free, then the place most of those people like. The starter breaks ties. If they don't within 3 hours, the earliest option wins.
4. The group gets the day, time, map link and who is coming, plus a reminder 3 hours before.

## How it is built

- `supabase/functions/hangout/`: the bot and the page's API. `rules.ts` holds the planning rules and `messages.ts` every word the bot says.
- `supabase/migrations/`: the database, in its own `hangout` schema.
- `web/`: the page that opens inside Telegram. Plain HTML, CSS and JavaScript, with no build step.

## Run the tests

You need Node 22.18 or later and a Postgres database whose name ends in `_test`. **Its `hangout` schema is erased on every run.**

```sh
npm install
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/hangout_test npm test
```

## Set it up

1. In [@BotFather](https://t.me/BotFather), create a bot with `/newbot`. Never commit its token.
2. Apply the migration to a Supabase project, and deploy the `hangout` function with JWT checks off. It checks every caller itself.
3. Save the token as the function secret `HANGOUT_BOT_TOKEN`. Function secrets are shared by the whole project, which is why the names start with `HANGOUT_`. `HANGOUT_TIMEZONE` (default `Asia/Tashkent`) and `HANGOUT_WEB_ORIGIN` (default `https://kuroloffs.github.io`) are optional.
4. Check that `web/config.js` holds the function's address. In the repository settings, set Pages to publish from GitHub Actions, then run the "Publish page" workflow.
5. In BotFather, use `/newapp` to add the page's address to the bot, with the short name `plan`.
6. With the `pg_net` extension on, connect the bot to Telegram:

   ```sql
   select net.http_post(
     url := 'https://PROJECT.supabase.co/functions/v1/hangout/connect',
     headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', (select cron_secret from hangout.settings)));
   ```

7. With the `pg_cron` extension on, run the timer every minute:

   ```sql
   select cron.schedule('hangout-tick', '* * * * *', $$
     select net.http_post(
       url := 'https://PROJECT.supabase.co/functions/v1/hangout/tick',
       headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', (select cron_secret from hangout.settings)))
   $$);
   ```
