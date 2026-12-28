# Prints a mark before and after each command. terminal-status.ts reads those.

unset ENV
if [[ -n ${MP_DEV_ENV+x} ]]; then
  export ENV=$MP_DEV_ENV
  unset MP_DEV_ENV
fi

# A login shell only loads this file in POSIX mode, and then it does not load the profile. So this ends that mode, and
# does the rest of what the shell would have done.
if shopt -qo posix; then
  set +o posix
  shopt -u inherit_errexit 2>/dev/null
  [[ $HISTFILE != ~/.sh_history ]] || HISTFILE=~/.bash_history
  [[ ! -r /etc/profile ]] || . /etc/profile
  for __mp_dev_profile in ~/.bash_profile ~/.bash_login ~/.profile; do
    [[ -r $__mp_dev_profile ]] || continue
    . "$__mp_dev_profile"
    break
  done
  unset __mp_dev_profile
fi

# Older ones have no PS0.
if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 404)); then
  __mp_dev_end() {
    local status=$?
    printf '\e]7717;end;%s\a' "$status"
    return "$status"
  }
  PS0='\e]7717;start\a'${PS0-}
  if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 501)); then
    # Not in the first place, which is the one that a profile sets when the user loads it again.
    PROMPT_COMMAND=${PROMPT_COMMAND-}
    PROMPT_COMMAND+=(__mp_dev_end)
  else
    PROMPT_COMMAND="__mp_dev_end${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
  fi
fi
