-- Asks Messages which accounts are switched on. Sends and changes nothing. macOS asks once whether
-- Command Center may control Messages; until then this fails with error -1743.
on run
	set said to ""
	tell application "Messages"
		if (count of (every account whose service type is iMessage and enabled is true)) > 0 then set said to said & "iMessage "
		if (count of (every account whose service type is SMS and enabled is true)) > 0 then set said to said & "SMS "
	end tell
	return said
end run
