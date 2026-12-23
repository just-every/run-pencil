#!/bin/bash
# start.sh RUN-FOLDER [BUILD-FOLDER]
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" REPO=$HOME/run-pencil RUN=$1 BUILD=${2:-$HOME/rig/build} NO_PROXY=127.0.0.1,localhost
cd $HOME/rig && nohup $HOME/reap node --no-warnings world.mjs >> $RUN/world.out 2>&1 &
