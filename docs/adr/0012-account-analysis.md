# ADR 0012: Learning from the numbers of an account

- Status: accepted
- Date: 2027-01-01

## Context

The owner wants to grow a page: which posts bring followers, where people leave a reel, when to post, what people ask. Until now only the latest views, reach, saves and shares were kept, and Instagram does not give the past of a post afterwards.

## Decisions

### Code calculates, the assistant advises
`analysis.ts` turns the stored numbers into medians, rates per 1000 people reached, rankings and a comparison with the period before. It is plain arithmetic, so the same question gets the same numbers and no model is paid for them. Whatever assistant the owner connects over MCP reads the result and gives advice. The result carries notes on how to read it: young posts had less time, small groups are chance, a missing number is not zero.

### Only the owner
`analyze_account` and `list_comments` exist only with the owner's key. Sharing an account's numbers shares what it did before: followers, views, reach, saves, shares, likes and comments. New followers per post, watch time, skip rate, the audience and the history are stored apart (`posts.detail`, `accounts.audience`, `account_days`, `post_days`) and no visibility opens them.

### Comments without people
The newest comments of the newest 25 posts are kept as text, without who wrote them and with every `@name` cut out. A name written as plain text is not recognized and stays. They are replaced at each reading, so a deleted comment goes here too. The owner's own replies are left out.

### Every day, whatever the schedule
A connected account is read once a day, also when sources are not refreshed by themselves, because a day that was not noted is gone. At first the last 30 days of the account are filled in, later the last three are looked at again, since Instagram can be two days late. The daily numbers of a post are kept for 400 days; posts and the days of the account stay until the account is disconnected.

### Less rather than nothing
Metrics differ by kind of post, and one unknown metric refuses the whole request. Then only the common ones are asked for. A missing permission or a reached limit leaves out that part and keeps what was known. Only a token that ended stops the reading.

## Not done

- Other people's accounts and hashtags: this way of signing in does not offer them.
- Stories: their numbers are gone after 24 hours, so a daily reading would catch only some.
- Posting, replying or deleting. The permission for comments would allow some of it, and nothing here uses that.
