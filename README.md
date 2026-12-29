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
2. Apply the migration and deploy the `hangout` function to a Supabase project.
3. Put the function's address, `https://PROJECT.supabase.co/functions/v1/hangout`, in `web/config.js`. In the repository settings, set Pages to publish from GitHub Actions, then run the "Publish page" workflow.
4. In BotFather, use `/newapp` to add the page to the bot with the short name `plan`.
5. Set these function secrets:

   | Name | Value |
   | --- | --- |
   | `BOT_TOKEN` | The token from BotFather |
   | `BOT_USERNAME` | The bot's username, without `@` |
   | `APP_LINK` | `https://t.me/BOT_USERNAME/plan` |
   | `WEB_ORIGIN` | The page's origin, such as `https://name.github.io` (no path) |
   | `WEBHOOK_SECRET`, `CRON_SECRET` | Two different long random strings of letters and digits |
   | `TIMEZONE` | Optional. `Asia/Tashkent` unless you set it |

6. Point Telegram at the function and add the command to the bot's menu:

   ```sh
   curl "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" --form-string "url=$FUNCTION_URL/telegram" \
     --form-string "secret_token=$WEBHOOK_SECRET" --form-string 'allowed_updates=["message","my_chat_member"]'
   curl "https://api.telegram.org/bot$BOT_TOKEN/setMyCommands" \
     --form-string 'commands=[{"command":"hangout","description":"Plan a hangout"}]'
   ```

7. Turn on the `pg_cron` and `pg_net` extensions, save the secret, and run the timer every minute:

   ```sql
   select vault.create_secret('YOUR_CRON_SECRET', 'hangout_cron_secret');
   select cron.schedule('hangout-tick', '* * * * *', $$
     select net.http_post(
       url := 'https://PROJECT.supabase.co/functions/v1/hangout/tick',
       headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret',
         (select decrypted_secret from vault.decrypted_secrets where name = 'hangout_cron_secret')))
   $$);
   ```
