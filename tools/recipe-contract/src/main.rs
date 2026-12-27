#![forbid(unsafe_code)]
//! Turns `spec/recipe.graphql` into the TypeScript and Zod modules in `src/generated`.

mod contract;
mod typescript;
mod zod;

use std::{env, error::Error, fs, path::Path};

use crate::contract::Contract;

fn main() -> Result<(), Box<dyn Error>> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    let [input, output] = args.as_slice() else {
        return Err("usage: recipe-contract <SDL file> <output directory>".into());
    };
    let ir = wesley_core::lower_schema_sdl(&fs::read_to_string(input)?)?;
    let contract = Contract::read(&ir)?;
    let modules = [
        ("recipe.types.ts", typescript::module(&ir, &contract)?),
        ("recipe.zod.ts", zod::module(&ir, &contract.recipe())?),
        ("recipe-draft.zod.ts", zod::module(&ir, &contract.draft())?),
    ];
    let output = Path::new(output);
    fs::create_dir_all(output)?;
    for (file, text) in modules {
        fs::write(output.join(file), text)?;
    }
    Ok(())
}
