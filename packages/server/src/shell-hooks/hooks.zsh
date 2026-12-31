# Prints a mark before and after each command. terminal-status.ts reads those.
#
# This is the .zshenv of a ZDOTDIR of its own. From here on, the shell finds the files of the user where they are.

if (( ${+MP_DEV_ZDOTDIR} )); then
  export ZDOTDIR=$MP_DEV_ZDOTDIR
  unset MP_DEV_ZDOTDIR
else
  unset ZDOTDIR
fi

# In a sandbox there is no .zshrc at first, and the shell would ask what to put in one.
[[ $HOME != /sandbox-home ]] || zsh-newuser-install() { : }

if [[ -o interactive ]]; then
  __mp_dev_start() { printf '\e]7717;start\a' }
  __mp_dev_end() { printf '\e]7717;end;%s\a' $? }
  typeset -ga preexec_functions precmd_functions
  preexec_functions+=(__mp_dev_start)
  precmd_functions+=(__mp_dev_end)
fi

[[ ! -r ${ZDOTDIR-$HOME}/.zshenv ]] || source ${ZDOTDIR-$HOME}/.zshenv
