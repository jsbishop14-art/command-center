-- Looks at one window of Messages or Phone and presses one named button in it, for reporting spam (CC19
-- spec sections 1 and 2). Each run does one small thing. What to press and when is decided in messages.py;
-- the values arrive as arguments and are never made part of this script. Pressing needs the Accessibility
-- permission. It works with these two apps only, and before every press it checks that the window is still
-- the one it was told about.
--
--   allowed                              may this program press buttons at all
--   open <address>                       opens sms:<number> or vmshow:
--   state <app>                          the window's title, whether a question is showing, and its buttons
--   choose <app> <title> <name>          the one menu item with this name
--   press <app> <title> <name>           the button with this name in the question that is showing
--   rows Phone                           the voicemail list, one line per row
--   row Phone <number> <words>           selects that row, if it still says these words
on run argv
	set what to item 1 of argv
	if what is "allowed" then
		tell application "System Events" to return (UI elements enabled) as text
	end if
	if what is "open" then
		set there to item 2 of argv
		if there does not start with "sms:" and there does not start with "vmshow:" then error "not that address" number 9002
		open location there
		return "ok"
	end if
	set appName to item 2 of argv
	if appName is not "Messages" and appName is not "Phone" then error "not that app" number 9002
	tell application "System Events"
		if not (exists process appName) then return "nowindow"
		tell process appName
			if (count of windows) is 0 then return "nowindow"
			if what is "state" then return my describe(window 1)
			if what is "rows" then return my listRows(window 1)
			if what is "row" then
				set n to (item 3 of argv) as integer
				set all to my rowsOf(window 1)
				if n > (count of all) then return "moved"
				if my wordsOf(item n of all) is not (item 4 of argv) then return "moved"
				set frontmost to true
				select item n of all
				return "ok"
			end if
			set wanted to item 4 of argv
			if (name of window 1) as text is not (item 3 of argv) then return "moved"
			if what is "press" then
				if (count of sheets of window 1) is not 1 then return "missing"
				set hits to {}
				repeat with e in (entire contents of sheet 1 of window 1)
					if (class of e is button) and (my nameOf(e) is wanted) then set end of hits to contents of e
				end repeat
				if (count of hits) is not 1 then return "missing"
				click item 1 of hits
				return "ok"
			end if
			if what is "choose" then
				if (count of sheets of window 1) is not 0 then return "missing"
				set hits to {}
				repeat with m in menu bar items of menu bar 1
					repeat with i in (menu items of menu 1 of m whose name is wanted)
						if enabled of i then set end of hits to contents of i
					end repeat
				end repeat
				if (count of hits) is not 1 then return "missing"
				set frontmost to true
				click item 1 of hits
				return "ok"
			end if
		end tell
	end tell
	error "not a thing it does" number 9002
end run

on nameOf(e)
	tell application "System Events"
		try
			set said to name of e
			if said is not missing value and said is not "" then return said as text
			return (title of e) as text
		on error
			return ""
		end try
	end tell
end nameOf

on describe(w)
	tell application "System Events"
		set out to "title" & tab & ((name of w) as text)
		if (count of sheets of w) > 0 then
			set out to out & linefeed & "asking"
			repeat with e in (entire contents of sheet 1 of w)
				if class of e is button then set out to out & linefeed & "button" & tab & my nameOf(e)
			end repeat
		end if
		return out
	end tell
end describe

on rowsOf(w)
	tell application "System Events"
		set all to {}
		repeat with e in (entire contents of w)
			if class of e is row then set end of all to contents of e
		end repeat
		return all
	end tell
end rowsOf

on wordsOf(r)
	tell application "System Events"
		set out to ""
		repeat with e in (entire contents of r)
			if class of e is static text then
				try
					set out to out & ((value of e) as text) & " | "
				end try
			end if
		end repeat
		return out
	end tell
end wordsOf

on listRows(w)
	set out to ""
	repeat with r in my rowsOf(w)
		set out to out & my wordsOf(contents of r) & linefeed
	end repeat
	return out
end listRows
