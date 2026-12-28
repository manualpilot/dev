# Prints a mark before and after each command. terminal-status.ts reads those.

function __mp_dev_start --on-event fish_preexec
    printf '\e]7717;start\a'
end

function __mp_dev_end --on-event fish_postexec
    printf '\e]7717;end;%s\a' $status
end
