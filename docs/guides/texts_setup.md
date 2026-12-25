# Set up texts and missed calls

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

In Settings, Assistant:

1. Turn on **Needs you**, and connect **EZ Binder** so clients, subs and jobs are matched by phone number. Without it you
   can still mark numbers as work, but the urgent alert has no jobs to go by.
2. Turn on **Texts screen**, **Missed calls** and **Send approved replies**. Leave **Urgent text alert** for step 5.
3. Under **People and cards**, list anyone who must never be read under **People to leave out**. Use phone numbers. A
   name works only if that person is in Command Center's Contacts or in EZ Binder. Command Center tells you which lines
   match nobody.
4. Under **Texts and calls**, enter your mobile number and press Save.

## 4. Allow it in macOS

Press **Check** under Texts and calls. Each line says Ready, or the exact step.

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
your Mac account. Command Center uses it for two files only, Messages and the call history, and opens both read only. If
Node is ever updated to a new folder, macOS asks for this again.

## 5. Try it

1. Open **Texts** in the menu. Mark a few unknown numbers as Work, Personal or Spam.
2. Send a reply to someone who expects it. It should say Sending, then Sent, and show on your phone.
3. If it says **Not sent**, open the same page on your iPhone and press **Open on iPhone**. The reply is filled in and you
   press send there. That button works until the reply goes out or Command Center restarts.
4. Turn on **Urgent text alert**. When a client with an active job has waited 2 hours, you get one text, an item on Needs
   you and a red line on the touch screen. Only time inside your alert hours counts.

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
- Voicemail is not included.
