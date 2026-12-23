/** 由 test-temp.mjs 带进测试进程：把临时目录换成这个测试专用的那个 */
const dir = process.env.VG_TEST_TEMP
if (dir) process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir
