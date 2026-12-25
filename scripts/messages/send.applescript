-- Sends one text through Messages. The three values arrive as arguments and are never made part of
-- this script: how (iMessage, SMS or chat), who (a number, an email or a chat id), the words.
-- Error 9001 means this Mac has no such account, so nothing was handed over.
on run argv
	set how to item 1 of argv
	set target to item 2 of argv
	set theWords to item 3 of argv
	tell application "Messages"
		if how is "chat" then
			send theWords to chat id target
			return "ok"
		end if
		if how is "SMS" then
			set found to (every account whose service type is SMS and enabled is true)
		else
			set found to (every account whose service type is iMessage and enabled is true)
		end if
		if (count of found) is 0 then error "no such account" number 9001
		send theWords to participant target of (item 1 of found)
	end tell
	return "ok"
end run
