# Set up texts, missed calls and voicemail

Command Center can show your work texts, who is waiting on whom, and who to call back, and it can send a reply you
approve. It reads this Mac's own Messages. Nothing goes to another company, and only your login sees it.

Do this once, about 15 minutes, on the Mac mini and your iPhone. Everything stays off until you turn it on. The go-live
guide (CC18) says when to turn it on.

## 1. On your iPhone

1. **Same account.** Settings, your name at the top. The Mac mini must use the same Apple Account in Messages and
   FaceTime.
2. **Regular (green) texts.** Settings, Apps, Messages, **Text Message Forwarding**. Switch on the Mac mini.
3. **Calls.** Settings, Apps, Phone, **Calls on Other Devices**. Switch it on, and switch on the Mac mini. This puts
   your missed calls in the Mac's call history.

Names can differ a little between iOS versions. If one is not there, search for it at the top of Settings.

## 2. On the Mac mini

1. Open **Messages**. In Messages, Settings, iMessage, sign in and switch on Messages in iCloud, so older texts arrive.
2. Open **FaceTime** and sign in. In its Settings, switch on **Calls from iPhone**.
3. Wait until your recent texts show in Messages.

## 3. Turn it on in Command Center

In Settings:

1. Turn on **Needs you list** under Needs you and sweep, and connect **EZ Binder** under Accounts, so clients, subs and jobs are matched by phone number. Without it you
   can still mark numbers as work, but the urgent alert has no jobs to go by.
2. Under Texts and calls, turn on **Texts screen**, **Missed calls** and **Send approved replies**. Leave **Urgent text alert** for step 5.
3. On the Texts screen card, list anyone who must never be read under **People to leave out**. Use phone numbers. A
   name works only if that person is in Command Center's Contacts or in EZ Binder. Command Center tells you which lines
   match nobody.
4. On the same card, enter your mobile number and press Save.

## 4. Allow it in macOS

Press **Check** on the Texts screen card. Each line says Ready, or the exact step.

| Line | Where |
| --- | --- |
| Full Disk Access | System Settings, Privacy & Security, Full Disk Access. Press +, then Cmd-Shift-G, and enter the file the line names. It ends in `node`. Switch it on |
| Automation for Messages | macOS asks the first time you press Check. Press Allow. To change it later: System Settings, Privacy & Security, Automation |
| Messages signed in | Messages, Settings, iMessage |
| Text forwarding | Step 1 above. It shows Ready after one regular text has arrived |

After changing Full Disk Access, restart Command Center in Terminal:

```
sh ~/command-center/scripts/service.sh pause
sh ~/command-center/scripts/service.sh start
```

Then press Check again. **What this allows:** Full Disk Access lets the program that runs Command Center read any file in
your Mac account. Command Center uses it for three things only, Messages, the call history and voicemail, and opens them read only. If
Node is ever updated to a new folder, macOS asks for this again.

## 5. Try it

1. Open **Texts** in the menu. Mark a few unknown numbers as Work, Personal or Spam.
2. Send a reply to someone who expects it. It should say Sending, then Sent, and show on your phone.
3. If it says **Not sent**, open the same page on your iPhone and press **Open on iPhone**. The reply is filled in and you
   press send there. That button works until the reply goes out or Command Center restarts.
4. Turn on **Urgent text alert**. When a client with an active job has waited 2 hours, you get one text, an item on Needs
   you and a red line on the touch screen. Only time inside your alert hours counts.

## 6. Voicemail

1. On the Mac mini open **Phone** and look at Voicemail. Your voicemails must show there. If they do not, check
   **Calls on Other Devices** from step 1 again.
2. In Settings, Texts and calls, turn on **Voicemail** and press **Check** on the Texts screen card. Voicemail must say Ready.
3. Open **Missed calls**. Each voicemail shows beside its call: what was said, how long it is, and **Play**.
4. Compare one or two with your iPhone. This part could only be tested on invented files, so this is its first real look.

Only you see voicemail. The touch screen shows how many are waiting and nothing else. A voicemail leaves the list when you
call or text the person back, press **No call back needed**, or delete it on your phone. The sweep reads what was said like
a text, except from people you left out, marked personal or spam. One with no caller ID stays on Missed calls only.

If the Check says macOS changed how voicemail is stored, leave the switch off and tell Claude. Everything else works.

## 7. Reporting spam to Apple: two self-tests

Command Center can press Apple's own **Delete and Report Spam** for you after you confirm a spam item. Apple has no other
way in, so it works the window on the Mac mini's screen, like a person would. That is why each kind has a test first, and
its switch stays off until the test passes. Without it nothing is lost: spam is hidden, and the item has a link to report
it on your iPhone.

1. System Settings, Privacy & Security, **Accessibility**. Switch on Terminal, for the tests, and the `node` file from
   step 4, for Command Center. **What this allows:** pressing buttons in other apps on this Mac.
2. Pick a spam text from a stranger that you want gone. It must be someone you never answered.
3. In Terminal:

```
cd ~/command-center
scripts/messages/selftest --report-junk 5615550123
```

   Type that sender's number in place of this one. The test shows the sender and the last line, and does nothing until you
   type yes. Then it reports that one conversation and checks that it is gone. macOS may ask to let Terminal control
   System Events: press Allow and run it again.
4. For a spam voicemail, the same with its number:

```
scripts/messages/selftest --report-voicemail 5615550123
```

5. Settings, Texts and calls shows each result on the **Spam by confirmation** card. After a pass, turn on **Report spam in
   Messages** or **Report spam voicemail** and press **Check**.

If a test does not pass, leave that switch off. Settings says why. The Mac must be logged in with the screen unlocked for
this to work. After a macOS update that changes the window, the switch turns itself off and Problems says so. Run the
test again then. It also turns itself off after three reports in a row that did not work.

## A test from Terminal

```
cd ~/command-center
scripts/messages/selftest
```

It shows the same checks and the times of your five newest threads, with no names or messages. To also send one text to
yourself and prove it arrived in Messages:

```
scripts/messages/selftest --send-to-me
```

Terminal needs its own Full Disk Access and Automation for this test. You can switch them off again afterwards.

## Good to know

- Only work contacts are read: people in EZ Binder, your Contacts, numbers you mark Work, and groups you include.
- For an unknown number Command Center keeps only the number and the time. Its messages are read when you open it.
- Command Center does not keep your messages. The one exception is the message shown on an urgent item, which is deleted
  30 days after the item closes.
- It never marks a text as read on your phone.
